/// <reference path="../../multiview-runtime.d.ts" />
(function () {
  'use strict';

  function coverScale(frame, width, height) {
    var ratio = width * frame.displayHeight / (height * frame.displayWidth);
    return [Math.min(ratio, 1), Math.min(1 / ratio, 1)];
  }

  function canvasSurface(canvas) {
    var painter = canvas.getContext('2d', { alpha: false });
    return {
      canvas: canvas, name: 'Canvas 2D',
      reset: function (width, height) { canvas.width = width; canvas.height = height; },
      update: function (index, frame) {
        var width = canvas.width / 2;
        var height = canvas.height / 2;
        var scale = coverScale(frame, width, height);
        var sourceWidth = frame.displayWidth * scale[0];
        var sourceHeight = frame.displayHeight * scale[1];
        painter.drawImage(frame, (frame.displayWidth - sourceWidth) / 2, (frame.displayHeight - sourceHeight) / 2,
          sourceWidth, sourceHeight, index % 2 * width, Math.floor(index / 2) * height, width, height);
        return true;
      },
      present: function () {}
    };
  }

  function shader(gl, type, source) {
    var result = gl.createShader(type);
    gl.shaderSource(result, source);
    gl.compileShader(result);
    if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(result));
    return result;
  }

  function colourConversion(frame) {
    var colour = frame.colorSpace;
    var red = 0.2126;
    var blue = 0.0722;
    if (colour && (colour.matrix === 'smpte170m' || colour.matrix === 'bt470bg')) {
      red = 0.299;
      blue = 0.114;
    } else if (colour && colour.matrix === 'bt2020-ncl') {
      red = 0.2627;
      blue = 0.0593;
    }
    var full = colour && colour.fullRange;
    var green = 1 - red - blue;
    var chroma = full ? 1 : 255 / 224;
    return {
      scale: [full ? 1 : 255 / 219, full ? 0 : 16 / 255],
      coefficients: [2 * (1 - red) * chroma, 2 * blue * (1 - blue) * chroma / green,
        2 * red * (1 - red) * chroma / green, 2 * (1 - blue) * chroma]
    };
  }

  function gpuSurface(canvas) {
    var gl = canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: false });
    if (!gl) return null;
    var vertex = shader(gl, gl.VERTEX_SHADER,
      'attribute vec2 position; attribute vec2 uv; uniform vec2 crop; varying vec2 point;' +
      'void main(){ gl_Position=vec4(position,0.,1.); point=(uv-0.5)*crop+0.5; }');
    var fragment = shader(gl, gl.FRAGMENT_SHADER,
      'precision mediump float; varying vec2 point; uniform sampler2D yTex,uTex,vTex;' +
      'uniform bool planar; uniform vec2 luma; uniform vec4 coeff;' +
      'void main(){ if(!planar){ gl_FragColor=texture2D(yTex,point); return; }' +
      'float y=(texture2D(yTex,point).r-luma.y)*luma.x;' +
      'float u=texture2D(uTex,point).r-0.501961;' +
      'float v=texture2D(vTex,point).r-0.501961;' +
      'gl_FragColor=vec4(y+coeff.x*v,y-coeff.y*u-coeff.z*v,y+coeff.w*u,1.); }');
    var program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.useProgram(program);
    var layoutBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, layoutBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,0,1, 1,-1,1,1, -1,1,0,0, 1,1,1,0]), gl.STATIC_DRAW);
    ['position', 'uv'].forEach(function (name, index) {
      var attribute = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, 2, gl.FLOAT, false, 16, index * 8);
    });
    ['yTex', 'uTex', 'vTex'].forEach(function (name, index) {
      gl.uniform1i(gl.getUniformLocation(program, name), index);
    });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    var planarLocation = gl.getUniformLocation(program, 'planar');
    var lumaLocation = gl.getUniformLocation(program, 'luma');
    var coeffLocation = gl.getUniformLocation(program, 'coeff');
    var cropLocation = gl.getUniformLocation(program, 'crop');
    var tiles = [];
    var generation = 0;
    var dirty = true;

    function setupTexture() {
      var texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 1, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, null);
      return texture;
    }

    function reset(width, height) {
      generation++;
      tiles.forEach(function (tile) { tile.textures.forEach(function (texture) { gl.deleteTexture(texture); }); });
      tiles = [];
      canvas.width = width;
      canvas.height = height;
      dirty = true;
      present();
    }

    function uploadPlane(tile, index, width, height, data) {
      gl.activeTexture(gl.TEXTURE0 + index);
      gl.bindTexture(gl.TEXTURE_2D, tile.textures[index]);
      var lastWidth = index ? Math.ceil(tile.width / 2) : tile.width;
      var lastHeight = index ? Math.ceil(tile.height / 2) : tile.height;
      if (lastWidth !== width || lastHeight !== height || !tile.planar) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, width, height, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, data);
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.LUMINANCE, gl.UNSIGNED_BYTE, data);
      }
    }

    async function update(index, frame) {
      var ticket = generation;
      var tile = tiles[index];
      if (!tile) {
        tile = { textures: [setupTexture(), setupTexture(), setupTexture()] };
        tiles[index] = tile;
      }
      if (frame.format === 'I420') {
        var width = frame.visibleRect.width;
        var height = frame.visibleRect.height;
        var chromaWidth = Math.ceil(width / 2);
        var chromaHeight = Math.ceil(height / 2);
        var lumaBytes = width * height;
        var chromaBytes = chromaWidth * chromaHeight;
        var length = lumaBytes + 2 * chromaBytes;
        if (!tile.bytes || tile.bytes.length !== length) tile.bytes = new Uint8Array(length);
        await frame.copyTo(tile.bytes, { layout: [
          { stride: width, offset: 0 },
          { stride: chromaWidth, offset: lumaBytes },
          { stride: chromaWidth, offset: lumaBytes + chromaBytes }
        ] });
        if (ticket !== generation) return false;
        uploadPlane(tile, 0, width, height, tile.bytes.subarray(0, lumaBytes));
        uploadPlane(tile, 1, chromaWidth, chromaHeight, tile.bytes.subarray(lumaBytes, lumaBytes + chromaBytes));
        uploadPlane(tile, 2, chromaWidth, chromaHeight, tile.bytes.subarray(lumaBytes + chromaBytes));
        tile.width = width;
        tile.height = height;
        tile.planar = true;
        tile.colour = colourConversion(frame);
      } else {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tile.textures[0]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
        tile.planar = false;
      }
      tile.crop = coverScale(frame, canvas.width, canvas.height);
      tile.ready = true;
      dirty = true;
      return true;
    }

    function present() {
      if (!dirty) return;
      dirty = false;
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      var width = canvas.width / 2;
      var height = canvas.height / 2;
      tiles.forEach(function (tile, index) {
        if (!tile.ready) return;
        gl.viewport(index % 2 * width, index < 2 ? height : 0, width, height);
        gl.uniform2fv(cropLocation, tile.crop);
        gl.uniform1i(planarLocation, tile.planar ? 1 : 0);
        if (tile.planar) {
          gl.uniform2fv(lumaLocation, tile.colour.scale);
          gl.uniform4fv(coeffLocation, tile.colour.coefficients);
        }
        tile.textures.forEach(function (tex, plane) {
          gl.activeTexture(gl.TEXTURE0 + plane);
          gl.bindTexture(gl.TEXTURE_2D, tex);
        });
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      });
    }

    return { canvas: canvas, name: 'WebGL colour planes', reset: reset, update: update, present: present };
  }

  window.createMultiviewSurface = function (canvas) {
    var candidate = canvas.cloneNode(false);
    try {
      var surface = gpuSurface(candidate);
      if (surface) {
        canvas.parentNode.replaceChild(candidate, canvas);
        return surface;
      }
    } catch (error) {}
    return canvasSurface(canvas);
  };
}());
