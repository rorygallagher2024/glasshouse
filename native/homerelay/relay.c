/*
 * homerelay: takes the remote's Home button, and others it is told to, before
 * LG's compositor sees them, on TVs with no remote key filters (webOS 2 and 3).
 * Started as "homerelay volume" it takes the volume keys instead and leaves the
 * rest alone, for webOS 5 and later.
 *
 * The Magic Remote shows up as two input devices with the same capabilities,
 * "LGE M-RCU - Builtin [0]", which the remote's events arrive on, and
 * "LGE M-RCU - Builtin [1]" beside it. This holds [0] exclusively (EVIOCGRAB)
 * and writes every event except the keys it takes into [1], where the compositor
 * reads them as before. Those are reported on stdout instead.
 *
 * Where the standard IR remote ("LGE RCU") and "LGE Simple Premium" are also
 * present, "LGE RCU" is held the same way and its events written into
 * "LGE Simple Premium". For the few IR keys Simple Premium lacks, the grab on
 * "LGE RCU" is dropped for that press so the compositor receives it directly,
 * then taken back on key-up (or after 5 s).
 *
 * Adapted from the relay of Home Helper (MIT, see LICENSE-HomeHelper), which
 * a 60UJ6519-ZA on webOS 3.9.3 ran with Glasshouse (#1222).
 *
 * stdin, one byte each: P keeps it running (with none for 2 s it lets go, with
 * a 10 s grace after waking from Quick Start+ suspend), Q stops it, h lets
 * Home go on to LG and H takes it again. K, codes with commas between and a
 * newline is every other button to hold back (filter.c refuses some).
 * stdout, one line each: DEVICE <path> <name>, READY, HOME 1, HOME 0,
 * KEY <code> 1, KEY <code> 0, RELEASED (three quick Home taps), FAIL <why>,
 * EXIT <code>. For the volume keys, MODE volume before READY, then VOL 1 or
 * VOL -1 for each press and repeat.
 *
 * Whatever way it ends, the kernel drops the grab when the process exits, so
 * the remotes go back to LG.
 */
#define _GNU_SOURCE
#include "filter.h"
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include <sys/file.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#define GRAB _IOW('E', 0x90, int)
#define NAME(len) _IOC(_IOC_READ, 'E', 0x06, len)
#define BITS(ev, len) _IOC(_IOC_READ, 'E', 0x20 + (ev), len)
#define KEYSTATE(len) _IOC(_IOC_READ, 'E', 0x18, len)
#define ABSINFO(axis) _IOR('E', 0x40 + (axis), int[6])

#define SOURCE "LGE M-RCU - Builtin [0]"
#define SIBLING "LGE M-RCU - Builtin [1]"
#define IR_SOURCE "LGE RCU"
#define IR_SIBLING "LGE Simple Premium"
#define LOCK_PATH "/tmp/glasshouse-homerelay.lock"
#define KEEPALIVE_MS 2000
/*
 * With Quick Start+ the TV suspends to RAM, and the relay and server sleep
 * with it. On waking, the relay can run before the server's next keepalive and
 * would drop the grab for a few seconds until restarted. A jump of more than a
 * second in CLOCK_BOOTTIME (which advances during sleep) gives the server this
 * long to send keepalives again.
 */
#define WAKE_GRACE_MS 10000
/* Maximum time the IR grab stays dropped while forwarding an unsupported key. */
#define PASSTHROUGH_MS 5000

enum exit_code {
  OK = 0,
  NO_SIBLING = 10,
  NO_SOURCE = 11,
  MISMATCH = 12,
  KEYS_HELD = 14,
  GRAB_FAILED = 17,
  RUNNING = 18,
  KEEPALIVE = 20,
  POLL_FAILED = 23,
  STDIN_CLOSED = 24,
  SOURCE_GONE = 25,
  READ_FAILED = 26,
  RELEASED = 27,
  WRITE_FAILED = 28,
  EVENTS_LOST = 29,
  STDOUT_FAILED = 30,
  CLEANUP_FAILED = 31
};

static volatile sig_atomic_t stopping;
static int output_failed;
/* The Magic Remote's buttons and the standard remote's, held back alike. */
static struct filter magic, ir;

static void on_signal(int n) { (void)n; stopping = 1; }

static uint64_t boot_ms(void) {
  struct timespec t;
#ifdef CLOCK_BOOTTIME
  if (clock_gettime(CLOCK_BOOTTIME, &t) == 0)
    return (uint64_t)t.tv_sec * 1000 + t.tv_nsec / 1000000;
#endif
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (uint64_t)t.tv_sec * 1000 + t.tv_nsec / 1000000;
}

static uint64_t now_ms(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (uint64_t)t.tv_sec * 1000 + t.tv_nsec / 1000000;
}

/* A stalled reader must never keep the remote grabbed by blocking a write. */
static int prepare_output(void) {
  struct stat st;
  if (fstat(1, &st) < 0) return -1;
  if (S_ISFIFO(st.st_mode) || S_ISSOCK(st.st_mode)) {
    int flags = fcntl(1, F_GETFL);
    if (flags < 0 || fcntl(1, F_SETFL, flags | O_NONBLOCK) < 0) return -1;
  }
  return 0;
}

static int report(const char *format, ...) {
  char line[256];
  va_list args;
  va_start(args, format);
  int n = vsnprintf(line, sizeof line, format, args);
  va_end(args);
  if (output_failed || n < 0 || n >= (int)sizeof line || write(1, line, n) != n) {
    output_failed = 1;
    return -1;
  }
  return 0;
}

/* Opening unrelated event devices can take hundreds of milliseconds on a CX.
 * Skip known mismatches, but still check the open fd and support TVs without sysfs. */
static int different_device(int number, const char *wanted) {
  char path[64], name[256];
  snprintf(path, sizeof path, "/sys/class/input/event%d/device/name", number);
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return 0;
  ssize_t n = read(fd, name, sizeof name);
  close(fd);
  if (n < 2 || name[n - 1] != '\n') return 0;
  name[n - 1] = 0;
  return strcmp(name, wanted) != 0;
}

/* Event numbers change between boots, so the devices are found by name. */
static int find_device(const char *wanted, int flags, int fast) {
  for (int i = 0; i < 32; i++) {
    if (fast && different_device(i, wanted)) continue;
    char path[32], name[256] = {0};
    snprintf(path, sizeof path, "/dev/input/event%d", i);
    int fd = open(path, flags | O_NONBLOCK | O_CLOEXEC);
    if (fd < 0) continue;
    if (ioctl(fd, NAME(sizeof name - 1), name) >= 0 && !strcmp(name, wanted)) {
      report("DEVICE %s %s\n", path, name);
      return fd;
    }
    close(fd);
  }
  return -1;
}

/* Events written into the sibling must mean the same there. */
static int same_capabilities(int a, int b) {
  unsigned char x[256], y[256];
  for (int type = 0; type < 4; type++) {
    memset(x, 0, sizeof x);
    memset(y, 0, sizeof y);
    if (ioctl(a, BITS(type, sizeof x), x) < 0 || ioctl(b, BITS(type, sizeof y), y) < 0) return 0;
    if (memcmp(x, y, sizeof x)) return 0;
  }
  for (int axis = 0; axis < 2; axis++) {
    int p[6], q[6];
    if (ioctl(a, ABSINFO(axis), p) < 0 || ioctl(b, ABSINFO(axis), q) < 0) return 0;
    if (memcmp(p + 1, q + 1, 5 * sizeof(int))) return 0;  /* all but the value */
  }
  return 1;
}

static int any_key_down(int fd) {
  unsigned char keys[256] = {0};
  if (ioctl(fd, KEYSTATE(sizeof keys), keys) < 0) return -1;
  for (unsigned i = 0; i < sizeof keys; i++)
    if (keys[i]) return 1;
  return 0;
}

/*
 * The IR receiver leaves Power down after it wakes the TV, and lifts it only
 * just before the next press (a C3, webOS 11.2.0), so waiting for it would
 * keep the relay off until then.
 */
static int power_left_down(int fd) {
  unsigned char keys[256] = {0};
  return ioctl(fd, KEYSTATE(sizeof keys), keys) >= 0 && only_key_down(keys, sizeof keys, POWER_KEY);
}

static int key_supported(const unsigned char *bits, int code) {
  return code >= 0 && code < 2048 && ((bits[code / 8] >> (code % 8)) & 1);
}

/* Hands one press of a key Simple Premium lacks back to LG: drop the grab and
 * write the press into LGE RCU, whose readers now include the compositor. */
static int ir_passthrough_begin(int ir_in, int *ir_grabbed, const struct ev *e) {
  if (ioctl(ir_in, GRAB, 0) < 0) return -1;
  *ir_grabbed = 0;
  struct ev w[2] = {*e, {0, 0, EV_SYN_TYPE, 0, 0}};
  return write(ir_in, w, sizeof w) == sizeof w ? 0 : -1;
}

/* Lift every key still down in the sibling, so none is left pressed. */
static int release_keys(int out) {
  unsigned char keys[256] = {0};
  if (ioctl(out, KEYSTATE(sizeof keys), keys) < 0) return -1;
  for (int k = 1; k < 2048; k++) {
    if (!(keys[k / 8] & (1 << (k % 8)))) continue;
    struct ev e[2] = {{0, 0, EV_KEY_TYPE, (uint16_t)k, 0}, {0, 0, EV_SYN_TYPE, 0, 0}};
    if (write(out, e, sizeof e) != sizeof e) return -1;
  }
  return 0;
}

/* One byte of a K list, which can arrive in pieces. Returns 0 once it ends. */
static int hold_list(char c, int start) {
  static unsigned char next[KEY_CODES / 8];
  static int code;
  if (start) {
    memset(next, 0, sizeof next);
    code = 0;
    return 1;
  }
  if (c >= '0' && c <= '9') {
    if (code < KEY_CODES) code = code * 10 + (c - '0');
    return 1;
  }
  filter_hold(next, code);
  code = 0;
  if (c != '\n') return 1;
  memcpy(magic.hold, next, sizeof next);
  memcpy(ir.hold, next, sizeof next);
  return 0;
}

/* Answers stdin. Returns 0 to go on, or why to stop. */
static int read_commands(uint64_t *last_keepalive) {
  char b[64];
  ssize_t n = read(0, b, sizeof b);
  if (n < 0 && (errno == EAGAIN || errno == EINTR)) return 0;
  if (n <= 0) return STDIN_CLOSED;
  *last_keepalive = now_ms();
  static int listing;
  for (ssize_t i = 0; i < n; i++) {
    if (listing) listing = hold_list(b[i], 0);
    else if (b[i] == 'K') listing = hold_list(0, 1);
    else if (b[i] == 'H' || b[i] == 'h') magic.pass_home = ir.pass_home = b[i] == 'h';
    else if (b[i] == 'Q') stopping = 1;
  }
  return 0;
}

/*
 * Before the grab: wait (up to 5 s, answering keepalives) until no key is
 * down on either device, and drop what is queued on the source, which LG has
 * already had. A key grabbed mid-press would never be lifted for LG. ir: this
 * is the standard remote's pair, where Power still down by then is left so.
 */
static int wait_until_idle(int in, int out, uint64_t *last_keepalive, int ir) {
  uint64_t deadline = now_ms() + 5000;
  for (;;) {
    struct ev queued[64];
    while (read(in, queued, sizeof queued) > 0) {}
    int held_in = any_key_down(in), held_out = any_key_down(out);
    if (held_in < 0 || held_out < 0) return SOURCE_GONE;
    if (!held_in && !held_out) return 0;
    if (now_ms() >= deadline) return ir && !held_out && power_left_down(in) ? 0 : KEYS_HELD;
    if (now_ms() - *last_keepalive > KEEPALIVE_MS) return KEEPALIVE;
    struct pollfd p = {0, POLLIN, 0};
    if (poll(&p, 1, 50) > 0) {
      if (p.revents & (POLLHUP | POLLERR)) return STDIN_CLOSED;
      int why = read_commands(last_keepalive);
      if (why) return why;
    }
    if (stopping) return OK;
  }
}

int main(int argc, char **argv) {
  int volume = argc > 1 && !strcmp(argv[1], "volume");
  signal(SIGPIPE, SIG_IGN);
  signal(SIGTERM, on_signal);
  signal(SIGINT, on_signal);
  if (prepare_output() < 0) return STDOUT_FAILED;
  fcntl(0, F_SETFL, fcntl(0, F_GETFL) | O_NONBLOCK);

  /* One relay at a time; another (Home Helper's) would fail at the grab. */
  int lock = open(LOCK_PATH, O_RDWR | O_CREAT | O_CLOEXEC, 0600);
  if (lock < 0 || flock(lock, LOCK_EX | LOCK_NB) < 0) {
    report("FAIL running\n");
    return RUNNING;
  }

  int receiver = volume && argc > 2 && !strcmp(argv[2], "mute");
  if (volume) report("MODE volume\n");
  int out = find_device(SIBLING, O_RDWR, receiver);
  if (out < 0) { report("FAIL no-sibling\n"); return NO_SIBLING; }
  int in = find_device(SOURCE, O_RDONLY, receiver);
  if (in < 0) { report("FAIL no-source\n"); return NO_SOURCE; }
  if (!same_capabilities(in, out)) { report("FAIL mismatch\n"); return MISMATCH; }

  /* The standard IR remote is optional: without both devices, only the Magic Remote is relayed. */
  int ir_in = -1, ir_out = find_device(IR_SIBLING, O_RDWR, receiver);
  if (ir_out >= 0) ir_in = find_device(IR_SOURCE, O_RDWR, receiver);
  if (ir_out >= 0 && ir_in < 0) { close(ir_out); ir_out = -1; }
  unsigned char ir_bits[256] = {0};
  if (ir_out >= 0 && ioctl(ir_out, BITS(EV_KEY_TYPE, sizeof ir_bits), ir_bits) < 0) {
    close(ir_in);
    close(ir_out);
    ir_in = ir_out = -1;
  }

  uint64_t last_keepalive = now_ms();
  int reason = wait_until_idle(in, out, &last_keepalive, 0);
  if (!reason && !stopping && ir_in >= 0) reason = wait_until_idle(ir_in, ir_out, &last_keepalive, 1);
  if (reason || stopping) {
    if (reason == KEYS_HELD) report("FAIL keys-held\n");
    report("EXIT %d\n", reason);
    return reason;
  }
  int ir_grabbed = 0;
  if (ioctl(in, GRAB, 1) < 0) { report("FAIL grab\n"); return GRAB_FAILED; }
  if (ir_in >= 0) {
    if (ioctl(ir_in, GRAB, 1) < 0) {
      /* If something else holds the IR device, still relay the Magic Remote. */
      close(ir_in);
      close(ir_out);
      ir_in = ir_out = -1;
    } else {
      ir_grabbed = 1;
    }
  }
  report("READY\n");

  magic.volume = ir.volume = volume;
  magic.mute = ir.mute = receiver;
  int ir_pass = -1;
  uint64_t ir_pass_since = 0;
  uint64_t last_turn = boot_ms(), grace_until = 0;
  struct pollfd p[3] = {{in, POLLIN, 0}, {0, POLLIN, 0}, {ir_in, POLLIN, 0}};
  int npoll = ir_in >= 0 ? 3 : 2;
  while (!stopping && !output_failed && !reason) {
    uint64_t turn = boot_ms();
    /* The loop turns every 50 ms at most; a second or more means the TV slept. */
    if (turn > last_turn && turn - last_turn > 1000) grace_until = now_ms() + WAKE_GRACE_MS;
    last_turn = turn;
    if (now_ms() >= grace_until && now_ms() - last_keepalive > KEEPALIVE_MS) { reason = KEEPALIVE; break; }
    /* A passthrough whose release never came: take the IR remote back. */
    if (ir_pass >= 0 && now_ms() - ir_pass_since > PASSTHROUGH_MS) {
      if (ioctl(ir_in, GRAB, 1) < 0) { reason = GRAB_FAILED; break; }
      ir_grabbed = 1;
      ir_pass = -1;
    }
    int r = poll(p, npoll, 50);
    if (r < 0) {
      if (errno == EINTR) continue;
      reason = POLL_FAILED;
      break;
    }
    if (p[1].revents & (POLLHUP | POLLERR)) { reason = STDIN_CLOSED; break; }
    if (p[1].revents & POLLIN) reason = read_commands(&last_keepalive);
    if (p[0].revents & (POLLHUP | POLLERR | POLLNVAL)) { reason = SOURCE_GONE; break; }
    if (ir_in >= 0 && (p[2].revents & (POLLHUP | POLLERR | POLLNVAL))) { reason = SOURCE_GONE; break; }

    if (ir_in >= 0 && (p[2].revents & POLLIN) && !reason) {
      struct ev e[64];
      ssize_t n = read(ir_in, e, sizeof e);
      if (n < 0 && (errno == EAGAIN || errno == EINTR)) {
        /* Try again on the next poll turn. */
      } else if (n < 0 && errno == ENODEV) {
        reason = SOURCE_GONE;
      } else if (n <= 0 || n % sizeof e[0]) {
        reason = READ_FAILED;
      } else {
        for (int i = 0; i < (int)(n / sizeof e[0]) && !reason; i++) {
          if (ir_pass >= 0) {
            /* Ungrabbed: LG already gets these (and our own write echoes back).
             * Re-grab once the handed key comes up. */
            if (e[i].type == EV_KEY_TYPE && e[i].code == ir_pass && e[i].value == 0) {
              if (ioctl(ir_in, GRAB, 1) < 0) reason = GRAB_FAILED;
              else ir_grabbed = 1;
              ir_pass = -1;
            }
            continue;
          }
          int a = filter_event(&ir, &e[i], now_ms());
          if (a == PASS && e[i].type == EV_KEY_TYPE && e[i].code != CURSOR_SHOW &&
              !key_supported(ir_bits, e[i].code)) {
            if (e[i].value == 1) {
              if (ir_passthrough_begin(ir_in, &ir_grabbed, &e[i]) < 0) { reason = WRITE_FAILED; break; }
              ir_pass = e[i].code;
              ir_pass_since = now_ms();
            }
            continue;
          }
          switch (a) {
            case HOME_DOWN: report("HOME 1\n"); break;
            case HOME_UP: report("HOME 0\n"); break;
            case KEY_DOWN: report("KEY %d 1\n", e[i].code); break;
            case KEY_UP: report("KEY %d 0\n", e[i].code); break;
            case VOL_MUTE: report("VOL mute\n"); break;
            case VOL_UP: report("VOL 1\n"); break;
            case VOL_DOWN: report("VOL -1\n"); break;
            case DROP: break;
            case RELEASE:
              if (e[i].code == HOME_KEY) {
                report("HOME 0\n");
                report("RELEASED\n");
                reason = RELEASED;
              } else {
                reason = EVENTS_LOST;
              }
              break;
            default:
              if (write(ir_out, &e[i], sizeof e[i]) != sizeof e[i]) reason = WRITE_FAILED;
          }
        }
      }
    }

    if (!(p[0].revents & POLLIN) || reason) continue;

    struct ev e[64];
    ssize_t n = read(in, e, sizeof e);
    if (n < 0 && (errno == EAGAIN || errno == EINTR)) continue;
    if (n < 0 && errno == ENODEV) { reason = SOURCE_GONE; break; }
    if (n <= 0 || n % sizeof e[0]) { reason = READ_FAILED; break; }
    for (int i = 0; i < (int)(n / sizeof e[0]) && !reason; i++) {
      switch (filter_event(&magic, &e[i], now_ms())) {
        case HOME_DOWN: report("HOME 1\n"); break;
        case HOME_UP: report("HOME 0\n"); break;
        case KEY_DOWN: report("KEY %d 1\n", e[i].code); break;
        case KEY_UP: report("KEY %d 0\n", e[i].code); break;
        case VOL_MUTE: report("VOL mute\n"); break;
        case VOL_UP: report("VOL 1\n"); break;
        case VOL_DOWN: report("VOL -1\n"); break;
        case DROP: break;
        case RELEASE:
          if (e[i].code == HOME_KEY) {
            report("HOME 0\n");
            report("RELEASED\n");
            reason = RELEASED;
          } else {
            reason = EVENTS_LOST;
          }
          break;
        default:
          if (write(out, &e[i], sizeof e[i]) != sizeof e[i]) reason = WRITE_FAILED;
      }
    }
  }
  if (output_failed && !reason) reason = STDOUT_FAILED;

  /* Lift what is down in each sibling before letting go of the remotes. */
  int cleanup = 0;
  if (release_keys(out) < 0 && reason != SOURCE_GONE) cleanup = 1;
  if (ioctl(in, GRAB, 0) < 0 && reason != SOURCE_GONE) cleanup = 1;
  if (ir_in >= 0) {
    if (release_keys(ir_out) < 0 && reason != SOURCE_GONE) cleanup = 1;
    if (ir_grabbed && ioctl(ir_in, GRAB, 0) < 0 && reason != SOURCE_GONE) cleanup = 1;
    close(ir_in);
    close(ir_out);
  }
  close(in);
  close(out);
  if (cleanup) report("FAIL cleanup\n");
  report("EXIT %d\n", cleanup ? CLEANUP_FAILED : reason);
  return cleanup ? CLEANUP_FAILED : reason;
}
