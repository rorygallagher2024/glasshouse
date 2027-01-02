#ifndef GLASSHOUSE_KEYFILTER_CONFIG_H
#define GLASSHOUSE_KEYFILTER_CONFIG_H

#include <stddef.h>
#include <stdint.h>

/* Little-endian ASCII "GHKF". */
#define KF_MAGIC   0x464B4847u
#define KF_VERSION 1u

#define KF_MAX_KEYS 64u
#define KF_SOCK_MAX 64u
#define KF_HEADER_SIZE 80u

#define KF_RUN_DIR        "/run/tvweb/keyfilter"
#define KF_SOCK_PREFIX    "/run/tvweb/keyfilter/"
#define KF_SOCK_PREFIX_LEN 21u
#define KF_CONFIG_PATH    "/run/tvweb/keyfilter/config.bin"

/* 1-byte synchronous acknowledgement returned by the server listener. */
#define KF_ACK_ACCEPT     0x41u /* 'A' - accepted, close socket now */
#define KF_ACK_HOLD       0x48u /* 'H' - press accepted, keep socket open for release */
#define KF_ACK_NEXT       0x4Eu /* 'N' - not handled, pass to LG */
#define KF_ACK_TIMEOUT_MS 100
#define KF_COOLDOWN_MS    3000
#define KF_MAX_HELD       8u

/* Return enum expected by starfish-keyfilters.so (measured on libpreProcess.so.1). */
#define KF_RESULT_NOT_ACCEPTED 0
#define KF_RESULT_ACCEPTED     1
#define KF_RESULT_NEXT_POLICY  2

/* Event state at KeyEvent + 0x28. */
#define KF_EV_PRESS   0u
#define KF_EV_RELEASE 1u
#define KF_EV_REPEAT  2u

/*
 * Binary config read from /run/tvweb/keyfilter/config.bin on each non-protected
 * key event. Total size is KF_HEADER_SIZE + count * 4 bytes (at most 336).
 */
struct kf_config {
  uint32_t magic;
  uint32_t version;
  uint32_t nonce;
  uint32_t count;
  char     sock_path[KF_SOCK_MAX];
  uint32_t codes[KF_MAX_KEYS];
};

/* 16-byte event packet written to the AF_UNIX SOCK_STREAM listener. */
struct kf_event {
  uint32_t magic;
  uint32_t nonce;
  uint32_t code;
  uint32_t ev;
};

/*
 * Hard denylist: navigation, volume, mute, power, Back, and Magic Remote
 * pointer visibility events (1198/1199) can never be intercepted by this
 * library, even if written into the config file.
 */
static inline int kf_code_protected(uint32_t code) {
  switch (code) {
    case 0u:    /* invalid */
    case 28u:   /* KEY_ENTER (OK) */
    case 103u:  /* KEY_UP */
    case 105u:  /* KEY_LEFT */
    case 106u:  /* KEY_RIGHT */
    case 108u:  /* KEY_DOWN */
    case 113u:  /* KEY_MUTE */
    case 114u:  /* KEY_VOLUMEDOWN */
    case 115u:  /* KEY_VOLUMEUP */
    case 116u:  /* KEY_POWER */
    case 158u:  /* KEY_BACK */
    case 412u:  /* LG IR_KEY_BACK (420 - 8) */
    case 1198u: /* Magic Remote cursor show */
    case 1199u: /* Magic Remote cursor hide */
      return 1;
    default:
      return 0;
  }
}

static inline int kf_config_valid(const struct kf_config *cfg, size_t bytes, size_t *sock_len_out) {
  static const char prefix[] = KF_SOCK_PREFIX;
  size_t i = 0;
  size_t len = 0;
  if (!cfg || bytes < KF_HEADER_SIZE) return 0;
  if (cfg->magic != KF_MAGIC || cfg->version != KF_VERSION) return 0;
  if (cfg->count > KF_MAX_KEYS) return 0;
  if (bytes < KF_HEADER_SIZE + (size_t)cfg->count * sizeof(uint32_t)) return 0;
  for (i = 0; i < KF_SOCK_PREFIX_LEN; i++) {
    if (cfg->sock_path[i] != prefix[i]) return 0;
  }
  len = KF_SOCK_PREFIX_LEN;
  if (cfg->sock_path[len] == '\0' || cfg->sock_path[len] == '.') return 0;
  while (len < KF_SOCK_MAX && cfg->sock_path[len] != '\0') {
    if (cfg->sock_path[len] == '/') return 0;
    len++;
  }
  if (len == KF_SOCK_PREFIX_LEN || len >= KF_SOCK_MAX) return 0;
  if (sock_len_out) *sock_len_out = len;
  return 1;
}

static inline int kf_config_matches(const struct kf_config *cfg, uint32_t code) {
  uint32_t i;
  if (!cfg || kf_code_protected(code)) return 0;
  for (i = 0; i < cfg->count; i++) {
    if (cfg->codes[i] == code) return 1;
  }
  return 0;
}

static inline void kf_build_event(struct kf_event *out, uint32_t nonce, uint32_t code, uint32_t ev) {
  out->magic = KF_MAGIC;
  out->nonce = nonce;
  out->code = code;
  out->ev = ev;
}

struct kf_time {
  int32_t sec;
  int32_t nsec;
};

struct kf_held {
  uint32_t code;
  uint32_t nonce;
  uint32_t seq;
  int32_t  fd;
  uint8_t  active;
};

struct kf_state {
  uint32_t       cooldown_active;
  struct kf_time cooldown_until;
  uint32_t       seq;
  uint32_t       taken; /* code of the last press accepted, until its release */
  struct kf_held held[KF_MAX_HELD];
};

static inline int kf_time_before(struct kf_time a, struct kf_time b) {
  if (a.sec != b.sec) return a.sec < b.sec;
  return a.nsec < b.nsec;
}

static inline struct kf_time kf_time_add_ms(struct kf_time t, int32_t ms) {
  t.sec += ms / 1000;
  t.nsec += (ms % 1000) * 1000000;
  if (t.nsec >= 1000000000) {
    t.sec += 1;
    t.nsec -= 1000000000;
  }
  return t;
}

static inline int32_t kf_time_remaining_ms(struct kf_time now, struct kf_time deadline) {
  int32_t dsec;
  int32_t dnsec;
  uint32_t ms;
  if (!kf_time_before(now, deadline)) return 0;
  dsec = deadline.sec - now.sec;
  dnsec = deadline.nsec - now.nsec;
  if (dnsec < 0) {
    dsec -= 1;
    dnsec += 1000000000;
  }
  if (dsec < 0) return 0;
  if (dsec > 2000000) return 2000000000;
  ms = (uint32_t)dsec * 1000u + (uint32_t)dnsec / 1000000u;
  return ms > 0u ? (int32_t)ms : 1;
}

static inline int kf_cooldown_check(struct kf_state *st, struct kf_time now) {
  if (!st || !st->cooldown_active) return 0;
  if (kf_time_before(now, st->cooldown_until)) return 1;
  st->cooldown_active = 0;
  return 0;
}

static inline void kf_cooldown_set(struct kf_state *st, struct kf_time now, int32_t ms) {
  if (!st) return;
  st->cooldown_until = kf_time_add_ms(now, ms);
  st->cooldown_active = 1;
}

static inline int kf_held_find(struct kf_state *st, uint32_t code) {
  uint32_t i;
  if (!st) return -1;
  for (i = 0; i < KF_MAX_HELD; i++) {
    if (st->held[i].active && st->held[i].code == code) return (int)i;
  }
  return -1;
}

/*
 * Choose a slot for a newly accepted hold-tracked press. Returns the slot index
 * and sets *evict_fd_out to a live fd to close if an older slot had to be reused.
 */
static inline int kf_held_alloc(struct kf_state *st, uint32_t code, uint32_t nonce, int32_t fd, int32_t *evict_fd_out) {
  uint32_t i;
  int idx = -1;
  uint32_t oldest_seq = 0u;
  if (evict_fd_out) *evict_fd_out = -1;
  if (!st) return -1;
  for (i = 0; i < KF_MAX_HELD; i++) {
    if (st->held[i].active && st->held[i].code == code) {
      idx = (int)i;
      break;
    }
  }
  if (idx < 0) {
    for (i = 0; i < KF_MAX_HELD; i++) {
      if (!st->held[i].active) {
        idx = (int)i;
        break;
      }
    }
  }
  if (idx < 0) {
    idx = 0;
    oldest_seq = st->held[0].seq;
    for (i = 1; i < KF_MAX_HELD; i++) {
      if ((int32_t)(st->held[i].seq - oldest_seq) < 0) {
        oldest_seq = st->held[i].seq;
        idx = (int)i;
      }
    }
  }
  if (st->held[idx].active && evict_fd_out) {
    *evict_fd_out = st->held[idx].fd;
  }
  st->seq++;
  st->held[idx].code = code;
  st->held[idx].nonce = nonce;
  st->held[idx].seq = st->seq;
  st->held[idx].fd = fd;
  st->held[idx].active = 1u;
  return idx;
}

static inline int32_t kf_held_clear(struct kf_state *st, int idx) {
  int32_t fd = -1;
  if (!st || idx < 0 || (uint32_t)idx >= KF_MAX_HELD || !st->held[idx].active) return -1;
  fd = st->held[idx].fd;
  st->held[idx].active = 0u;
  st->held[idx].fd = -1;
  st->held[idx].code = 0u;
  st->held[idx].nonce = 0u;
  st->held[idx].seq = 0u;
  return fd;
}

/*
 * The result to return for an event. LG never saw the last accepted press, so
 * its repeats and release are kept from LG too, however late the server
 * answers: LG opens its own guide on the release of Guide alone.
 */
static inline int kf_settle(struct kf_state *st, uint32_t code, uint32_t ev, int result) {
  if (ev == KF_EV_PRESS) {
    if (result == KF_RESULT_ACCEPTED) st->taken = code;
    else if (st->taken == code) st->taken = 0u;
    return result;
  }
  if (st->taken != code) return result;
  if (ev == KF_EV_RELEASE) st->taken = 0u;
  return KF_RESULT_ACCEPTED;
}

#endif
