/* Host test of the Home filter: cc -std=c99 -o /tmp/t test_filter.c filter.c && /tmp/t */
#include "filter.h"
#include <stdio.h>
#include <stdlib.h>

static int failures;
static void expect(int got, int want, const char *what) {
  if (got != want) {
    fprintf(stderr, "FAIL %s: got %d, want %d\n", what, got, want);
    failures++;
  }
}
static struct ev key(uint16_t code, int32_t value) {
  struct ev e = {0, 0, EV_KEY_TYPE, code, value};
  return e;
}

int main(void) {
  struct filter f = {0};
  struct ev e;

  e = key(103, 1); expect(filter_event(&f, &e, 0), PASS, "another key goes on");
  e.type = 2; expect(filter_event(&f, &e, 0), PASS, "pointer movement goes on");
  e = key(CURSOR_SHOW, 1); expect(filter_event(&f, &e, 0), PASS, "cursor show goes on");

  e = key(HOME_KEY, 1); expect(filter_event(&f, &e, 1000), HOME_DOWN, "Home down is reported");
  e = key(HOME_KEY, 2); expect(filter_event(&f, &e, 1400), DROP, "a held Home's repeat is dropped");
  e = key(HOME_KEY, 1); expect(filter_event(&f, &e, 1500), DROP, "a second down while down is dropped");
  e = key(HOME_KEY, 0); expect(filter_event(&f, &e, 2500), HOME_UP, "a held Home's release is reported");
  e = key(HOME_KEY, 0); expect(filter_event(&f, &e, 2600), DROP, "a release without a press is dropped");

  /* Three quick taps hand the remote back; the third's release says so. */
  for (int i = 0; i < 3; i++) {
    uint64_t t = 10000 + i * 300;
    e = key(HOME_KEY, 1); expect(filter_event(&f, &e, t), HOME_DOWN, "tap down");
    e = key(HOME_KEY, 0); expect(filter_event(&f, &e, t + 100), i < 2 ? HOME_UP : RELEASE, "tap up");
  }

  /* Two taps, another key, a tap: no release. */
  f = (struct filter){0};
  for (int i = 0; i < 3; i++) {
    uint64_t t = 20000 + i * 300;
    if (i == 2) { e = key(108, 1); filter_event(&f, &e, t - 50); }
    e = key(HOME_KEY, 1); filter_event(&f, &e, t);
    e = key(HOME_KEY, 0); expect(filter_event(&f, &e, t + 100), HOME_UP, "taps broken by another key");
  }

  /* Taps more than two seconds apart do not add up. */
  f = (struct filter){0};
  for (int i = 0; i < 3; i++) {
    uint64_t t = 30000 + i * 1500;
    e = key(HOME_KEY, 1); filter_event(&f, &e, t);
    e = key(HOME_KEY, 0); expect(filter_event(&f, &e, t + 100), HOME_UP, "slow taps");
  }

  /* The volume keys go on where Home is taken, and Home where they are. */
  f = (struct filter){0};
  e = key(VOL_UP_KEY, 1); expect(filter_event(&f, &e, 0), PASS, "Volume Up goes on");
  e = key(VOL_UP_KEY, 0); expect(filter_event(&f, &e, 0), PASS, "and its release");
  f.volume = 1;
  e = key(VOL_UP_KEY, 1); expect(filter_event(&f, &e, 0), VOL_UP, "Volume Up is taken");
  e = key(VOL_UP_KEY, 2); expect(filter_event(&f, &e, 0), VOL_UP, "held, it steps on");
  e = key(VOL_UP_KEY, 0); expect(filter_event(&f, &e, 0), DROP, "its release is dropped");
  e = key(VOL_DOWN_KEY, 1); expect(filter_event(&f, &e, 0), VOL_DOWN, "Volume Down is taken");
  e = key(VOL_DOWN_KEY, 0); expect(filter_event(&f, &e, 0), DROP, "and its release dropped");
  e = key(103, 1); expect(filter_event(&f, &e, 0), PASS, "another key goes on");
  for (int i = 0; i < 3; i++) {
    e = key(HOME_KEY, 1); expect(filter_event(&f, &e, 100 + i * 300), PASS, "Home goes on");
    e = key(HOME_KEY, 0); expect(filter_event(&f, &e, 200 + i * 300), PASS, "and three quick taps");
  }

  e.type = EV_SYN_TYPE; e.code = SYN_DROPPED_CODE; e.value = 0;
  expect(filter_event(&f, &e, 40000), RELEASE, "lost events let go");
  e.code = 0; expect(filter_event(&f, &e, 40000), PASS, "SYN_REPORT goes on");

  /* Power left down by a wake, alone or with another key. */
  unsigned char keys[96] = {0};
  expect(only_key_down(keys, sizeof keys, POWER_KEY), 0, "no key down");
  keys[POWER_KEY / 8] = 1 << (POWER_KEY % 8);
  expect(only_key_down(keys, sizeof keys, POWER_KEY), 1, "Power alone");
  keys[VOL_UP_KEY / 8] |= 1 << (VOL_UP_KEY % 8);
  expect(only_key_down(keys, sizeof keys, POWER_KEY), 0, "Power and Volume Up");
  keys[VOL_UP_KEY / 8] = 0;
  keys[POWER_KEY / 8] = 1 << (POWER_KEY % 8);
  keys[HOME_KEY / 8 % 96] |= 1;
  expect(only_key_down(keys, sizeof keys, POWER_KEY), 0, "Power and a key further on");

  if (failures) return 1;
  printf("homerelay filter: all checks pass\n");
  return 0;
}
