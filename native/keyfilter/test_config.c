#include <assert.h>
#include <stdio.h>
#include <string.h>

#include "config.h"

static void fill_header(struct kf_config *cfg, uint32_t nonce, uint32_t count, const char *sock) {
  memset(cfg, 0, sizeof(*cfg));
  cfg->magic = KF_MAGIC;
  cfg->version = KF_VERSION;
  cfg->nonce = nonce;
  cfg->count = count;
  if (sock) {
    size_t n = strlen(sock);
    assert(n < KF_SOCK_MAX);
    memcpy(cfg->sock_path, sock, n + 1);
  }
}

int main(void) {
  struct kf_config cfg;
  struct kf_event pkt;
  size_t sock_len = 0;
  uint32_t i;

  /* 1. Binary wire layout matches server/lib/nativekeyfilter.js. */
  assert(sizeof(struct kf_event) == 16u);
  assert(sizeof(struct kf_config) == KF_HEADER_SIZE + KF_MAX_KEYS * sizeof(uint32_t));
  assert(offsetof(struct kf_config, sock_path) == 16u);
  assert(offsetof(struct kf_config, codes) == KF_HEADER_SIZE);

  /* 2. Protected key denylist. */
  const uint32_t denied[] = { 0u, 28u, 103u, 105u, 106u, 108u, 113u, 114u, 115u, 116u, 158u, 412u, 1198u, 1199u };
  for (i = 0; i < sizeof(denied) / sizeof(denied[0]); i++) {
    assert(kf_code_protected(denied[i]) == 1);
  }
  const uint32_t allowed[] = { 773u, 362u, 241u, 139u, 402u, 403u, 398u, 399u, 400u, 401u, 428u, 1037u, 1038u, 1042u, 1086u };
  for (i = 0; i < sizeof(allowed) / sizeof(allowed[0]); i++) {
    assert(kf_code_protected(allowed[i]) == 0);
  }

  /* 3. Valid configs: 0, 1, and KF_MAX_KEYS entries. */
  fill_header(&cfg, 0x12345678u, 0u, "/run/tvweb/keyfilter/gh.sock");
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE, &sock_len) == 1);
  assert(sock_len == strlen("/run/tvweb/keyfilter/gh.sock"));

  fill_header(&cfg, 0x12345678u, 1u, "/run/tvweb/keyfilter/gh.sock");
  cfg.codes[0] = 362u;
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE + 4u, &sock_len) == 1);

  fill_header(&cfg, 0xdeadbeefu, KF_MAX_KEYS, "/run/tvweb/keyfilter/keys-12345.sock");
  for (i = 0; i < KF_MAX_KEYS; i++) cfg.codes[i] = 200u + i;
  assert(kf_config_valid(&cfg, sizeof(cfg), &sock_len) == 1);
  assert(sock_len == strlen("/run/tvweb/keyfilter/keys-12345.sock"));

  /* 4. Invalid configs rejected. */
  assert(kf_config_valid(NULL, sizeof(cfg), &sock_len) == 0);
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE - 1u, &sock_len) == 0);

  fill_header(&cfg, 1u, 0u, "/run/tvweb/keyfilter/gh.sock");
  cfg.magic = 0x11111111u;
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE, &sock_len) == 0);

  fill_header(&cfg, 1u, 0u, "/run/tvweb/keyfilter/gh.sock");
  cfg.version = KF_VERSION + 1u;
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE, &sock_len) == 0);

  fill_header(&cfg, 1u, KF_MAX_KEYS + 1u, "/run/tvweb/keyfilter/gh.sock");
  assert(kf_config_valid(&cfg, sizeof(cfg), &sock_len) == 0);

  fill_header(&cfg, 1u, 2u, "/run/tvweb/keyfilter/gh.sock");
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE + 4u, &sock_len) == 0);

  fill_header(&cfg, 1u, 0u, "");
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE, &sock_len) == 0);

  fill_header(&cfg, 1u, 0u, "relative.sock");
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE, &sock_len) == 0);

  fill_header(&cfg, 1u, 0u, "/tmp/gh.sock");
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE, &sock_len) == 0);

  fill_header(&cfg, 1u, 0u, "/run/tvweb/keyfilter/");
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE, &sock_len) == 0);

  fill_header(&cfg, 1u, 0u, "/run/tvweb/keyfilter/.hidden");
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE, &sock_len) == 0);

  fill_header(&cfg, 1u, 0u, "/run/tvweb/keyfilter/../x.sock");
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE, &sock_len) == 0);

  fill_header(&cfg, 1u, 0u, "/run/tvweb/keyfilter/sub/x.sock");
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE, &sock_len) == 0);

  fill_header(&cfg, 1u, 0u, "/run/tvweb/keyfilter/gh.sock");
  memset(cfg.sock_path + KF_SOCK_PREFIX_LEN, 'a', KF_SOCK_MAX - KF_SOCK_PREFIX_LEN);
  assert(kf_config_valid(&cfg, KF_HEADER_SIZE, &sock_len) == 0);

  /* 5. Matching obeys denylist even if a protected code is injected. */
  fill_header(&cfg, 0xabcdef01u, 3u, "/run/tvweb/keyfilter/gh.sock");
  cfg.codes[0] = 412u; /* protected Back */
  cfg.codes[1] = 1199u; /* protected cursor hide */
  cfg.codes[2] = 1037u; /* Netflix */
  assert(kf_config_matches(&cfg, 412u) == 0);
  assert(kf_config_matches(&cfg, 1199u) == 0);
  assert(kf_config_matches(&cfg, 1037u) == 1);
  assert(kf_config_matches(&cfg, 1038u) == 0);
  assert(kf_config_matches(NULL, 1037u) == 0);

  /* 6. Event packet builder, ACK constants, cooldown, and held slot tracking. */
  assert(KF_ACK_ACCEPT == 0x41u);
  assert(KF_ACK_HOLD == 0x48u);
  assert(KF_ACK_NEXT == 0x4Eu);
  assert(KF_ACK_TIMEOUT_MS == 100);
  assert(KF_COOLDOWN_MS == 3000);
  kf_build_event(&pkt, 0x89abcdefu, 1037u, KF_EV_PRESS);
  assert(pkt.magic == KF_MAGIC);
  assert(pkt.nonce == 0x89abcdefu);
  assert(pkt.code == 1037u);
  assert(pkt.ev == KF_EV_PRESS);

  struct kf_time t0 = { 10, 800000000 };
  struct kf_time t1 = kf_time_add_ms(t0, 500);
  assert(t1.sec == 11 && t1.nsec == 300000000);
  assert(kf_time_before(t0, t1) == 1);
  assert(kf_time_before(t1, t0) == 0);
  assert(kf_time_before(t1, t1) == 0);
  assert(kf_time_remaining_ms(t0, t1) == 500);
  assert(kf_time_remaining_ms(t1, t1) == 0);
  assert(kf_time_remaining_ms(t1, t0) == 0);
  struct kf_time almost = { 11, 299999999 };
  assert(kf_time_remaining_ms(almost, t1) == 1);

  struct kf_state st;
  memset(&st, 0, sizeof(st));
  assert(kf_cooldown_check(&st, t0) == 0);
  kf_cooldown_set(&st, t0, KF_COOLDOWN_MS);
  struct kf_time mid = { 13, 799999999 };
  struct kf_time end = { 13, 800000000 };
  assert(kf_cooldown_check(&st, mid) == 1);
  assert(kf_cooldown_check(&st, end) == 0);
  assert(st.cooldown_active == 0);

  int32_t evict_fd = -1;
  int s0 = kf_held_alloc(&st, 362u, 0x11u, 10, &evict_fd);
  assert(s0 == 0 && evict_fd == -1);
  assert(kf_held_find(&st, 362u) == 0);
  assert(kf_held_find(&st, 773u) == -1);
  /* Duplicate press for same code replaces slot and reports old fd to close. */
  assert(kf_held_alloc(&st, 362u, 0x11u, 11, &evict_fd) == 0);
  assert(evict_fd == 10);
  /* Fill remaining slots, then verify oldest slot is evicted on overflow. */
  for (i = 1; i < KF_MAX_HELD; i++) {
    int si = kf_held_alloc(&st, 400u + i, 0x11u, 20 + (int32_t)i, &evict_fd);
    assert(si == (int)i && evict_fd == -1);
  }
  assert(kf_held_alloc(&st, 773u, 0x11u, 99, &evict_fd) == 0);
  assert(evict_fd == 11);
  assert(kf_held_find(&st, 362u) == -1);
  assert(kf_held_find(&st, 773u) == 0);
  assert(kf_held_clear(&st, 0) == 99);
  assert(kf_held_find(&st, 773u) == -1);
  assert(kf_held_clear(&st, 0) == -1);

  /* 7. LG gets no release or repeat of a press it never saw, and all of a press it did. */
  memset(&st, 0, sizeof(st));
  assert(kf_settle(&st, 362u, KF_EV_PRESS, KF_RESULT_ACCEPTED) == KF_RESULT_ACCEPTED);
  assert(kf_settle(&st, 363u, KF_EV_RELEASE, KF_RESULT_NEXT_POLICY) == KF_RESULT_NEXT_POLICY);
  assert(kf_settle(&st, 362u, KF_EV_REPEAT, KF_RESULT_NEXT_POLICY) == KF_RESULT_ACCEPTED);
  assert(kf_settle(&st, 362u, KF_EV_RELEASE, KF_RESULT_NEXT_POLICY) == KF_RESULT_ACCEPTED);
  assert(kf_settle(&st, 362u, KF_EV_RELEASE, KF_RESULT_NEXT_POLICY) == KF_RESULT_NEXT_POLICY);
  /* A press handed back to LG while the button is down (Programme info over an input) goes to LG whole. */
  assert(kf_settle(&st, 358u, KF_EV_PRESS, KF_RESULT_ACCEPTED) == KF_RESULT_ACCEPTED);
  assert(kf_settle(&st, 358u, KF_EV_PRESS, KF_RESULT_NEXT_POLICY) == KF_RESULT_NEXT_POLICY);
  assert(kf_settle(&st, 358u, KF_EV_RELEASE, KF_RESULT_NEXT_POLICY) == KF_RESULT_NEXT_POLICY);

  printf("keyfilter config tests passed\n");
  return 0;
}
