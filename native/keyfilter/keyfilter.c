/*
 * Freestanding ARM32 Thumb-2 Weston key filter plugin for webOS 11.
 *
 * Loaded dynamically by /usr/lib/weston/starfish-keyfilters.so via
 * com.webos.surfacemanager.keyFiltersCpp. Zero libc or external library
 * dependencies: uses direct Linux ARM EABI syscalls.
 *
 * Fail-open: for a press, any missing/invalid config, protected key code,
 * socket connect failure, short write, timeout, or non-accept ACK returns
 * KF_RESULT_NEXT_POLICY (2) so LG's own key filters handle it.
 *
 * After a poll timeout on a press or repeat, the plugin skips contacting the
 * server for KF_COOLDOWN_MS so a stuck server does not stall the compositor on
 * every mapped key event. Hold-tracked presses receive KF_ACK_HOLD ('H') and
 * keep their socket open until the matching release; closing that socket on
 * timeout, cooldown, or restart notifies the server to cancel its hold timer.
 */
#include "config.h"

#define O_RDONLY        0
#define O_NOFOLLOW      0x8000  /* ARM32 Linux octal 0100000 (differs from x86) */
#define O_CLOEXEC       0x80000

#define AF_UNIX         1
#define SOCK_STREAM     1
#define SOCK_NONBLOCK   0x800
#define SOCK_CLOEXEC    0x80000
#define MSG_DONTWAIT    0x40
#define MSG_NOSIGNAL    0x4000
#define POLLIN          1
#define CLOCK_MONOTONIC 1
#define EINTR           4

#define SYS_read          3
#define SYS_open          5
#define SYS_close         6
#define SYS_poll          168
#define SYS_clock_gettime 263
#define SYS_socket        281
#define SYS_connect       283
#define SYS_sendto        290

struct pollfd_min {
  int32_t fd;
  int16_t events;
  int16_t revents;
};

struct sockaddr_un_min {
  uint16_t sun_family;
  char     sun_path[KF_SOCK_MAX];
};

static struct kf_state g_state;

static inline long sc3(long nr, long a0, long a1, long a2) {
  register long r0 __asm__("r0") = a0;
  register long r1 __asm__("r1") = a1;
  register long r2 __asm__("r2") = a2;
  register long r7 __asm__("r7") = nr;
  __asm__ volatile("svc #0"
                   : "+r"(r0)
                   : "r"(r1), "r"(r2), "r"(r7)
                   : "memory");
  return r0;
}

static inline long sc6(long nr, long a0, long a1, long a2, long a3, long a4, long a5) {
  register long r0 __asm__("r0") = a0;
  register long r1 __asm__("r1") = a1;
  register long r2 __asm__("r2") = a2;
  register long r3 __asm__("r3") = a3;
  register long r4 __asm__("r4") = a4;
  register long r5 __asm__("r5") = a5;
  register long r7 __asm__("r7") = nr;
  __asm__ volatile("svc #0"
                   : "+r"(r0)
                   : "r"(r1), "r"(r2), "r"(r3), "r"(r4), "r"(r5), "r"(r7)
                   : "memory");
  return r0;
}

static inline int kf_now(struct kf_time *out) {
  return sc3(SYS_clock_gettime, CLOCK_MONOTONIC, (long)out, 0) == 0;
}

static inline void kf_close_slot(int idx) {
  int32_t fd = kf_held_clear(&g_state, idx);
  if (fd >= 0) sc3(SYS_close, fd, 0, 0);
}

static inline void kf_close_all_held(void) {
  uint32_t i;
  for (i = 0; i < KF_MAX_HELD; i++) {
    kf_close_slot((int)i);
  }
}

static inline void kf_enter_cooldown(void) {
  struct kf_time now;
  kf_close_all_held();
  if (kf_now(&now)) {
    kf_cooldown_set(&g_state, now, KF_COOLDOWN_MS);
  }
}

static inline int kf_send_and_poll(long sfd, uint32_t nonce, uint32_t code, uint32_t ev, uint8_t *ack_out, int *timed_out_out) {
  struct kf_event pkt;
  if (timed_out_out) *timed_out_out = 0;
  kf_build_event(&pkt, nonce, code, ev);
  long sent = sc6(SYS_sendto, sfd, (long)&pkt, (long)sizeof(pkt),
                  MSG_DONTWAIT | MSG_NOSIGNAL, 0, 0);
  if (sent != (long)sizeof(struct kf_event)) return 0;

  struct kf_time now;
  struct kf_time deadline;
  int have_deadline = kf_now(&now);
  if (have_deadline) deadline = kf_time_add_ms(now, KF_ACK_TIMEOUT_MS);

  struct pollfd_min pfd;
  pfd.fd = (int32_t)sfd;
  pfd.events = POLLIN;
  long pr = 0;
  int32_t wait_ms = KF_ACK_TIMEOUT_MS;
  int retries = 0;
  for (;;) {
    pfd.revents = 0;
    pr = sc3(SYS_poll, (long)&pfd, 1, wait_ms);
    if (pr != -EINTR) break;
    if (++retries >= 8) {
      pr = 0;
      break;
    }
    if (have_deadline && kf_now(&now)) {
      wait_ms = kf_time_remaining_ms(now, deadline);
      if (wait_ms <= 0) {
        pr = 0;
        break;
      }
    } else {
      wait_ms = 10;
    }
  }
  if (pr == 0) {
    if (timed_out_out) *timed_out_out = 1;
    return 0;
  }
  if (pr > 0 && (pfd.revents & POLLIN)) {
    uint8_t ack = 0;
    long rn = sc3(SYS_read, sfd, (long)&ack, 1);
    if (rn == 1) {
      if (ack_out) *ack_out = ack;
      return 1;
    }
  }
  return 0;
}

__attribute__((visibility("default")))
void init(void *iface) {
  /* starfish-keyfilters.so logs an error when init is missing; nothing to do. */
  (void)iface;
}

static int kf_ask_server(uint32_t code, uint32_t ev) {
  if (g_state.cooldown_active) {
    struct kf_time now;
    if (kf_now(&now) && kf_cooldown_check(&g_state, now)) {
      kf_close_all_held();
      return KF_RESULT_NEXT_POLICY;
    }
    g_state.cooldown_active = 0;
  }

  long fd = sc3(SYS_open, (long)KF_CONFIG_PATH, O_RDONLY | O_NOFOLLOW | O_CLOEXEC, 0);
  if (fd < 0) {
    kf_close_all_held();
    return KF_RESULT_NEXT_POLICY;
  }

  struct kf_config cfg;
  long n = sc3(SYS_read, fd, (long)&cfg, (long)sizeof(cfg));
  sc3(SYS_close, fd, 0, 0);
  if (n <= 0) {
    kf_close_all_held();
    return KF_RESULT_NEXT_POLICY;
  }

  size_t sock_len = 0;
  if (!kf_config_valid(&cfg, (size_t)n, &sock_len)) {
    kf_close_all_held();
    return KF_RESULT_NEXT_POLICY;
  }

  int held_idx = kf_held_find(&g_state, code);
  if (ev == KF_EV_RELEASE && held_idx >= 0) {
    if (g_state.held[held_idx].nonce != cfg.nonce || !kf_config_matches(&cfg, code)) {
      kf_close_slot(held_idx);
      return KF_RESULT_NEXT_POLICY;
    }
    kf_send_and_poll(g_state.held[held_idx].fd, cfg.nonce, code, ev, NULL, NULL);
    kf_close_slot(held_idx);
    return KF_RESULT_ACCEPTED;
  }

  if (!kf_config_matches(&cfg, code)) {
    if (held_idx >= 0) kf_close_slot(held_idx);
    return KF_RESULT_NEXT_POLICY;
  }

  if (ev == KF_EV_REPEAT && held_idx >= 0) {
    if (g_state.held[held_idx].nonce == cfg.nonce) {
      return KF_RESULT_ACCEPTED;
    }
    kf_close_slot(held_idx);
    return KF_RESULT_NEXT_POLICY;
  }

  if (ev == KF_EV_PRESS && held_idx >= 0) {
    kf_close_slot(held_idx);
  }

  long sfd = sc3(SYS_socket, AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
  if (sfd < 0) return KF_RESULT_NEXT_POLICY;

  struct sockaddr_un_min sa;
  sa.sun_family = AF_UNIX;
  size_t i;
  for (i = 0; i <= sock_len; i++) {
    sa.sun_path[i] = cfg.sock_path[i];
  }

  int result = KF_RESULT_NEXT_POLICY;
  int keep_open = 0;
  int timed_out = 0;
  long conn = sc3(SYS_connect, sfd, (long)&sa, (long)(2u + sock_len + 1u));
  if (conn == 0) {
    uint8_t ack = 0;
    if (kf_send_and_poll(sfd, cfg.nonce, code, ev, &ack, &timed_out)) {
      if (ack == KF_ACK_HOLD && ev == KF_EV_PRESS) {
        int32_t evict_fd = -1;
        kf_held_alloc(&g_state, code, cfg.nonce, (int32_t)sfd, &evict_fd);
        if (evict_fd >= 0) sc3(SYS_close, evict_fd, 0, 0);
        keep_open = 1;
        result = KF_RESULT_ACCEPTED;
      } else if (ack == KF_ACK_ACCEPT) {
        result = KF_RESULT_ACCEPTED;
      }
    }
  }
  if (!keep_open) sc3(SYS_close, sfd, 0, 0);
  /* A release answered late is a busy server, not a stuck one: the next press finds out. */
  if (timed_out && ev != KF_EV_RELEASE) kf_enter_cooldown();

  return result;
}

__attribute__((visibility("default")))
int handleGlasshouseKeys(void *keyEvent) {
  if (!keyEvent) return KF_RESULT_NEXT_POLICY;

  const uint8_t *raw = (const uint8_t *)keyEvent;
  uint32_t code = *(const uint32_t *)(raw + 0x24);
  uint32_t ev = *(const uint32_t *)(raw + 0x28);

  if (kf_code_protected(code) || ev > KF_EV_REPEAT) return KF_RESULT_NEXT_POLICY;
  return kf_settle(&g_state, code, ev, kf_ask_server(code, ev));
}
