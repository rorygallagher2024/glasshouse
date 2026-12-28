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
#define KF_ACK_ACCEPT     0x41u /* 'A' */
#define KF_ACK_NEXT       0x4Eu /* 'N' */
#define KF_ACK_TIMEOUT_MS 100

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

#endif
