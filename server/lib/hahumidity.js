/*
 * The humidity beside a temperature on the Home Assistant bar and Glasshouse
 * Home's row (lib/habar.js): sensor.x_humidity of sensor.x_temperature, as Home
 * Assistant names one device's two readings.
 *
 * Strict ES5: runs on node 0.10 and 0.12.
 */
'use strict';

// A humidity that was not there is looked for again this long after.
var MISSING_MS = 10 * 60 * 1000;
var missing = {};

function humidityOf(id) {
  return /^sensor\.[a-z0-9_]+_temperature$/.test(id) ? id.replace(/_temperature$/, '_humidity') : '';
}

function temperatureOf(id) {
  return /^sensor\.[a-z0-9_]+_humidity$/.test(id) ? id.replace(/_humidity$/, '_temperature') : '';
}

// The humidities to read along with the listed entities. One listed itself
// keeps its own tile.
function wanted(ids) {
  return ids.map(humidityOf).filter(function (id) {
    return id && ids.indexOf(id) === -1 && !(Date.now() - missing[id] < MISSING_MS);
  });
}

/*
 * The humidity reading to show with the listed entity id, or null. ents and
 * errs are what reading the listed entities and read (from wanted) gave.
 */
function beside(id, read, ents, errs) {
  var humidity = humidityOf(id);
  if (read.indexOf(humidity) === -1 || errs[id]) return null;
  var ent = ents[humidity];
  if (!ent) {
    // One that could not be read this time is asked for again at the next.
    if (/^no entity /.test(errs[humidity] || '')) missing[humidity] = Date.now();
    return null;
  }
  var attrs = ent.attributes || {};
  return attrs.device_class === 'humidity' && isFinite(parseFloat(ent.state)) ? ent : null;
}

module.exports = { humidityOf: humidityOf, temperatureOf: temperatureOf, wanted: wanted, beside: beside };
