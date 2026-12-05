(function () {
  'use strict';

  function showMessage(message) {
    var platform = window.PalmSystem;
    var back = document.getElementById('unsupported-back');
    function goBack() {
      if (platform && typeof platform.platformBack === 'function') platform.platformBack();
    }
    document.getElementById('controls').hidden = true;
    document.getElementById('unsupported-status').textContent = message;
    document.getElementById('unsupported').hidden = false;
    back.addEventListener('click', goBack);
    document.addEventListener('keydown', function (event) {
      if (event.keyCode !== 461 && event.keyCode !== 27) return;
      event.preventDefault();
      goBack();
    });
    back.focus();
    if (platform && typeof platform.stageReady === 'function') platform.stageReady();
  }

  // Older webOS engines cannot parse the player. The template keeps its scripts
  // inert until the browser has the decoder they need.
  if (typeof window.VideoDecoder !== 'function') {
    showMessage(t('multiview.noDecoder', 'This TV’s browser cannot decode video for Multiview.'));
    var request = new XMLHttpRequest();
    request.open('POST', '/api/iptv/multiview', true);
    request.setRequestHeader('Content-Type', 'application/json');
    request.send(JSON.stringify({ action: 'poll', supported: false }));
    return;
  }

  var template = /** @type {HTMLTemplateElement} */ (document.getElementById('player-scripts'));
  var scripts = template.content.querySelectorAll('script');
  function load(index) {
    if (index >= scripts.length) return;
    var script = document.createElement('script');
    script.src = scripts[index].getAttribute('src');
    script.onload = function () { load(index + 1); };
    script.onerror = function () {
      showMessage(t('multiview.unreachable', 'Multiview could not reach Glasshouse on this TV. Check that its server is running, then open Multiview again.'));
    };
    document.body.appendChild(script);
  }
  load(0);
})();
