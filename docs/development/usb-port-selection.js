/*
 * Example for the C1's three labelled sockets. No hardware access.
 * A bus number or hub power bit cannot identify a socket on the case.
 * Use the sockets verified for the exact board and firmware.
 * With [3], only USB 3 is offered. 'All' requires all three sockets.
 *
 * Supply only sockets switched off by Glasshouse in switchedOff. Recheck
 * each operation for faults and each power cut for attached devices.
 * Record successful changes individually and recompute after restoring.
 */

// var choices = [
//   { id: 'all', title: 'All external USB ports', ports: [1, 2, 3] },
//   { id: '1', title: 'USB 1', ports: [1] },
//   { id: '2', title: 'USB 2', ports: [2] },
//   { id: '3', title: 'USB 3', ports: [3] }
// ];
//
// function offeredChoices(verified) {
//   return choices.filter(function (choice) {
//     return choice.ports.every(function (port) { return verified.indexOf(port) !== -1; });
//   });
// }
//
// function selectedPorts(verified, requested) {
//   var allowed = offeredChoices(verified);
//   var selected = [];
//   requested.forEach(function (id) {
//     var choice = allowed.filter(function (item) { return item.id === id; })[0];
//     if (!choice) throw new Error('Unverified USB selection');
//     choice.ports.forEach(function (port) {
//       if (selected.indexOf(port) === -1) selected.push(port);
//     });
//   });
//   return selected.sort();
// }
//
// function standbyChanges(verified, requested, switchedOff, inStandby, safe) {
//   var wanted = inStandby ? selectedPorts(verified, requested) : [];
//   var pending = switchedOff.filter(function (port) { return wanted.indexOf(port) === -1; });
//
//   // A failed restore stays pending. Finish restores before any new power cut.
//   return {
//     restore: pending.filter(function (port) { return safe(port, 'restore'); }),
//     disable: pending.length ? [] : wanted.filter(function (port) {
//       return switchedOff.indexOf(port) === -1 && safe(port, 'disable');
//     })
//   };
// }
