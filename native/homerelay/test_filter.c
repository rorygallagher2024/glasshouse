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
  e = key(MUTE_KEY, 1); expect(filter_event(&f, &e, 0), PASS, "ordinary volume leaves Mute to LG");
  f.mute = 1;
  expect(filter_event(&f, &e, 0), VOL_MUTE, "receiver takes Mute");
  e = key(MUTE_KEY, 2); expect(filter_event(&f, &e, 0), DROP, "no repeat toggles");
  e = key(MUTE_KEY, 0); expect(filter_event(&f, &e, 0), DROP, "no release toggle");
  e = key(VOL_UP_KEY, 1); expect(filter_event(&f, &e, 0), VOL_UP, "Volume Up is taken");
  e = key(VOL_UP_KEY, 2); expect(filter_event(&f, &e, 0), VOL_UP, "held, it steps on");
  expect(filter_event(&f, &e, 50), DROP, "a fast repeat is not sent or queued");
  expect(filter_event(&f, &e, 159), DROP, "wait for the receiver");
  expect(filter_event(&f, &e, 160), VOL_UP, "the next held step");
  e = key(VOL_DOWN_KEY, 2); expect(filter_event(&f, &e, 161), VOL_DOWN, "reverse repeat does not wait");
  expect(filter_event(&f, &e, 162), DROP, "same direction is still paced");
  e = key(VOL_UP_KEY, 0); expect(filter_event(&f, &e, 163), DROP, "its release is dropped");
  e = key(VOL_UP_KEY, 1); expect(filter_event(&f, &e, 170), VOL_UP, "a new press never waits for a repeat");
  f.mute = 0;
  e = key(VOL_UP_KEY, 2);
  expect(filter_event(&f, &e, 180), VOL_UP, "ordinary volume repeat");
  expect(filter_event(&f, &e, 190), VOL_UP, "soundbar repeats are unchanged");
  f.mute = 1;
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

  /* Buttons held back: reported, their repeats dropped, all others untouched. */
  f = (struct filter){0};
  expect(filter_hold(f.hold, 362), 1, "Guide can be held back");
  e = key(362, 1); expect(filter_event(&f, &e, 50000), KEY_DOWN, "a held-back button is reported");
  e = key(362, 2); expect(filter_event(&f, &e, 50100), DROP, "its repeat is dropped");
  e = key(362, 0); expect(filter_event(&f, &e, 50200), KEY_UP, "its release is reported");
  e = key(362, 0); expect(filter_event(&f, &e, 50300), PASS, "a release LG had the press of goes on");
  e = key(358, 1); expect(filter_event(&f, &e, 50400), PASS, "a button not asked for goes on");
  e = key(358, 0); expect(filter_event(&f, &e, 50500), PASS, "and so does its release");

  /* The list changes while a button is down: its release goes where its press went. */
  e = key(362, 1); filter_event(&f, &e, 51000);
  for (unsigned i = 0; i < sizeof f.hold; i++) f.hold[i] = 0;
  e = key(362, 0); expect(filter_event(&f, &e, 51100), KEY_UP, "held back until let go");
  e = key(362, 1); expect(filter_event(&f, &e, 51200), PASS, "then LG's again");
  filter_hold(f.hold, 362);
  e = key(362, 0); expect(filter_event(&f, &e, 51300), PASS, "a press LG had is lifted for LG");

  /* Never held back, whatever is asked. */
  int never[] = {-1, 0, 28, 103, 105, 106, 108, 113, 114, 115, 116, 174, 272, 352, 353, 412, HOME_KEY, CURSOR_SHOW, 1199, 5000};
  for (unsigned i = 0; i < sizeof never / sizeof never[0]; i++)
    expect(filter_hold(f.hold, never[i]), 0, "a button the TV cannot be used without");

  /* Home left to LG: it goes on, and three quick taps still give all back. */
  f = (struct filter){0};
  f.pass_home = 1;
  for (int i = 0; i < 3; i++) {
    uint64_t t = 60000 + i * 300;
    e = key(HOME_KEY, 1); expect(filter_event(&f, &e, t), PASS, "Home goes on down");
    e = key(HOME_KEY, 2); expect(filter_event(&f, &e, t + 50), PASS, "and its repeat");
    e = key(HOME_KEY, 0); expect(filter_event(&f, &e, t + 100), i < 2 ? PASS : RELEASE, "and up");
  }
  /* Taken again while it is down: still LG's until it is up. */
  f = (struct filter){0};
  f.pass_home = 1;
  e = key(HOME_KEY, 1); filter_event(&f, &e, 70000);
  f.pass_home = 0;
  e = key(HOME_KEY, 0); expect(filter_event(&f, &e, 71000), PASS, "a Home LG had is lifted for LG");
  e = key(HOME_KEY, 1); expect(filter_event(&f, &e, 72000), HOME_DOWN, "the next is taken");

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
