const input = document.querySelector('#audio-file');
const dropZone = document.querySelector('#drop-zone');
const workspace = document.querySelector('#workspace');
const startSlider = document.querySelector('#clip-start');
const lengthSlider = document.querySelector('#clip-length');
const startTime = document.querySelector('#start-time');
const lengthTime = document.querySelector('#length-time');
const durationLabel = document.querySelector('#duration-label');
const fileName = document.querySelector('#file-name');
const canvas = document.querySelector('#waveform');
const ctx = canvas.getContext('2d');
const status = document.querySelector('#status');
const previewButton = document.querySelector('#preview');
const downloadButton = document.querySelector('#download');
const startOver = document.querySelector('#start-over');
const fadeIn = document.querySelector('#fade-in');
const fadeOut = document.querySelector('#fade-out');
const waveformHint = document.querySelector('#waveform-hint');

let audioContext;
let buffer;
let video;
let videoSource;
let videoGain;
let currentSource;
let selectedName = 'my-chime';
let mediaDuration = 0;
let previewTimer;
let objectUrl;
let waveformEnvelope = [];
let maxRms = 0;
let maxPeak = 0;
let playheadTime = null;
let animationFrame;
let exporting = false;

function time(seconds) {
  const whole = Math.max(0, Math.floor(Number(seconds) || 0));
  const secs = String(whole % 60).padStart(2, '0');
  const mins = Math.floor(whole / 60);
  if (mins >= 60) return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}:${secs}`;
  return `${mins}:${secs}`;
}

function parseTime(value) {
  const parts = String(value).trim().split(':');
  // Reject empty fields ("", "1:") and more than three groups ("1:2:3:4") instead of
  // silently reading "" as 0 or folding extra groups into a huge number of seconds.
  if (parts.length > 3 || parts.some((part) => part.trim() === '')) return NaN;
  const numbers = parts.map(Number);
  if (numbers.some((part) => !Number.isFinite(part) || part < 0)) return NaN;
  return numbers.reduce((total, part) => total * 60 + part, 0);
}

function selectedLength() { return Number(lengthSlider.value); }
function selectedStart() { return Number(startSlider.value); }
function totalDuration() { return buffer?.duration || mediaDuration; }
function isVideoFile(file) { return file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|ogv)$/i.test(file.name); }

function buildWaveform(bufferToRead) {
  const bins = 1800;
  const channels = Array.from({ length: bufferToRead.numberOfChannels }, (_, channel) => bufferToRead.getChannelData(channel));
  waveformEnvelope = new Array(bins);
  maxRms = 0;
  maxPeak = 0;
  for (let bin = 0; bin < bins; bin++) {
    const start = Math.floor((bin * bufferToRead.length) / bins);
    const end = Math.max(start + 1, Math.floor(((bin + 1) * bufferToRead.length) / bins));
    const stride = Math.max(1, Math.floor((end - start) / 128));
    let sumSquares = 0, peak = 0, count = 0;
    for (let i = start; i < end; i += stride) {
      let squareSum = 0;
      for (const channel of channels) {
        const sample = channel[i] || 0;
        squareSum += sample * sample;
        peak = Math.max(peak, Math.abs(sample));
      }
      sumSquares += squareSum / channels.length;
      count++;
    }
    const rms = count ? Math.sqrt(sumSquares / count) : 0;
    waveformEnvelope[bin] = { rms, peak };
    maxRms = Math.max(maxRms, rms);
    maxPeak = Math.max(maxPeak, peak);
  }
}

function seekVideo(seconds) {
  if (Math.abs(video.currentTime - seconds) < 0.01) return Promise.resolve();
  return new Promise((resolve) => {
    video.addEventListener('seeked', resolve, { once: true });
    video.currentTime = seconds;
  });
}

function refreshControls() {
  const duration = totalDuration();
  if (!duration) return;
  // Use the slider's own minimum (1s, or the file duration when the file is shorter than 1s)
  // so very short files are not forced to a clip length longer than the file itself.
  const minLength = Number(lengthSlider.min) || 1;
  const maxLength = Math.max(minLength, duration);
  lengthSlider.max = maxLength;
  const maxStart = Math.max(0, duration - selectedLength());
  startSlider.max = maxStart;
  if (selectedStart() > maxStart) startSlider.value = maxStart;
  const actualLength = Math.min(selectedLength(), duration - selectedStart());
  lengthSlider.value = Math.max(minLength, actualLength);
  startTime.value = time(selectedStart());
  lengthTime.value = time(actualLength);
  canvas.setAttribute('aria-valuemax', String(Math.floor(Math.max(0, duration - actualLength))));
  canvas.setAttribute('aria-valuenow', String(Math.floor(selectedStart())));
  canvas.setAttribute('aria-valuetext', `Clip starts at ${time(selectedStart())}. Use left and right arrow keys to move the start.`);
  drawWaveform();
}

function resizeCanvas() {
  const ratio = window.devicePixelRatio || 1;
  const box = canvas.getBoundingClientRect();
  const pixelWidth = Math.round(box.width * ratio);
  const pixelHeight = Math.round(box.height * ratio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function drawWaveform() {
  const duration = totalDuration();
  if (!duration) return;
  resizeCanvas();
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  ctx.clearRect(0, 0, width, height);
  if (buffer && waveformEnvelope.length) {
    const plotHeight = height - 18;
    const center = plotHeight / 2;
    const barStep = width / waveformEnvelope.length;
    for (let i = 0; i < waveformEnvelope.length; i++) {
      const { rms, peak } = waveformEnvelope[i];
      const relativeLoudness = maxRms ? Math.sqrt(rms / maxRms) : 0;
      const rmsHeight = Math.max(2, relativeLoudness * plotHeight * 0.72);
      const peakHeight = maxPeak ? (peak / maxPeak) * plotHeight * 0.9 : 2;
      const x = i * barStep;
      ctx.fillStyle = '#9476d8';
      ctx.fillRect(x, center - rmsHeight / 2, Math.max(1, barStep * 0.72), rmsHeight);
      ctx.fillStyle = '#c5b5ee';
      ctx.fillRect(x + barStep * 0.36, center - peakHeight / 2, Math.max(1, barStep * 0.16), peakHeight);
    }
  } else {
    ctx.fillStyle = '#b5a8d5';
    ctx.fillRect(0, (height - 18) / 2, width, 1);
  }
  const clipStart = (selectedStart() / duration) * width;
  const clipEnd = ((selectedStart() + selectedLength()) / duration) * width;
  ctx.fillStyle = 'rgba(35, 18, 76, .46)';
  ctx.fillRect(0, 0, clipStart, height);
  ctx.fillRect(clipEnd, 0, width - clipEnd, height);
  ctx.strokeStyle = '#4d209b';
  ctx.lineWidth = 2;
  ctx.strokeRect(clipStart + 1, 1, Math.max(1, clipEnd - clipStart - 2), height - 2);
  if (playheadTime !== null && playheadTime >= selectedStart() && playheadTime <= selectedStart() + selectedLength()) {
    const playheadX = (playheadTime / duration) * width;
    ctx.fillStyle = '#f0a928';
    ctx.fillRect(playheadX - 1, 0, 3, height);
  }
  ctx.strokeStyle = '#c8bfdc';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, height - 15);
  ctx.lineTo(width, height - 15);
  ctx.stroke();
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#6f667e';
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  ctx.fillText('0:00', 3, height - 1);
  ctx.textAlign = 'center';
  ctx.fillText(time(duration / 2), width / 2, height - 1);
  ctx.textAlign = 'right';
  ctx.fillText(time(duration), width - 3, height - 1);
}

function disposeMedia() {
  if (currentSource) { try { currentSource.stop(); } catch {} currentSource = null; }
  window.clearTimeout(previewTimer);
  window.cancelAnimationFrame(animationFrame);
  if (video) {
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
    video = null;
  }
  // Release the Web Audio nodes that belonged to the previous video as well.
  if (videoSource) { try { videoSource.disconnect(); } catch {} videoSource = null; }
  if (videoGain) { try { videoGain.disconnect(); } catch {} videoGain = null; }
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
  buffer = null;
  mediaDuration = 0;
  waveformEnvelope = [];
  maxRms = 0;
  maxPeak = 0;
  playheadTime = null;
  previewButton.textContent = '▶ Preview clip';
}

// Returns the editor to the initial "pick a file" state, releasing all media resources.
function resetEditor() {
  disposeMedia();
  input.value = '';
  workspace.hidden = true;
  dropZone.hidden = false;
  startOver.hidden = true;
}

function displayLoaded(file, duration) {
  selectedName = file.name.replace(/\.[^/.]+$/, '').replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'my-chime';
  fileName.textContent = file.name;
  durationLabel.textContent = `${time(duration)} total`;
  startSlider.value = 0;
  lengthSlider.min = Math.min(1, duration);
  lengthSlider.max = duration;
  lengthSlider.value = duration;
  workspace.hidden = false;
  dropZone.hidden = true;
  startOver.hidden = false;
  refreshControls();
  status.textContent = 'Choose any section from the full recording.';
}

async function loadVideo(file) {
  objectUrl = URL.createObjectURL(file);
  video = document.createElement('video');
  video.preload = 'metadata';
  video.playsInline = true;
  video.muted = false;
  video.src = objectUrl;
  video.style.position = 'fixed';
  video.style.left = '-9999px';
  document.body.append(video);
  await new Promise((resolve, reject) => {
    video.addEventListener('loadedmetadata', resolve, { once: true });
    video.addEventListener('error', reject, { once: true });
  });
  if (!Number.isFinite(video.duration)) throw new Error('Video duration is unavailable');
  mediaDuration = video.duration;
  audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
  videoSource = audioContext.createMediaElementSource(video);
  videoGain = audioContext.createGain();
  videoSource.connect(videoGain);
  videoGain.connect(audioContext.destination);
}

async function loadFile(file) {
  if (!file || exporting) return;
  disposeMedia();
  try {
    status.textContent = 'Getting your sound ready…';
    if (isVideoFile(file)) {
      await loadVideo(file);
      displayLoaded(file, mediaDuration);
      waveformHint.textContent = 'Video timeline selected. Upload an audio file to see its sound waveform.';
      status.textContent = 'Video loaded. Its sound will be captured as the selected section plays.';
    } else {
      audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
      buffer = await audioContext.decodeAudioData(await file.arrayBuffer());
      mediaDuration = buffer.duration;
      buildWaveform(buffer);
      displayLoaded(file, buffer.duration);
      waveformHint.textContent = 'Taller bars are louder. Tap or click the waveform to set the clip start.';
    }
  } catch (error) {
    console.error(error);
    // Go back to the picker so the editor never keeps showing stale controls for a file
    // that failed to load. The status line sits outside #workspace, so it stays visible.
    resetEditor();
    status.textContent = 'That file could not be read. Please try another audio or video file.';
  }
}

function scheduleFade(length) {
  const now = audioContext.currentTime;
  const inSeconds = Math.min(Number(fadeIn.value), length / 2);
  const outSeconds = Math.min(Number(fadeOut.value), length / 2);
  videoGain.gain.cancelScheduledValues(now);
  videoGain.gain.setValueAtTime(inSeconds ? 0 : 1, now);
  if (inSeconds) videoGain.gain.linearRampToValueAtTime(1, now + inSeconds);
  if (outSeconds) videoGain.gain.setValueAtTime(1, now + Math.max(inSeconds, length - outSeconds));
  if (outSeconds) videoGain.gain.linearRampToValueAtTime(0, now + length);
}

function finishVideoPlayback() {
  if (!video) return;
  video.pause();
  videoGain.gain.cancelScheduledValues(audioContext.currentTime);
  videoGain.gain.setValueAtTime(1, audioContext.currentTime);
  currentSource = null;
  playheadTime = null;
  window.cancelAnimationFrame(animationFrame);
  drawWaveform();
  previewButton.textContent = '▶ Preview clip';
}

function animateVideoPlayhead() {
  if (!video || video.paused) return;
  playheadTime = video.currentTime;
  drawWaveform();
  animationFrame = window.requestAnimationFrame(animateVideoPlayhead);
}

async function playPreview() {
  if (!totalDuration() || exporting) return;
  if (currentSource || (video && !video.paused)) {
    if (currentSource?.stop) { try { currentSource.stop(); } catch {} }
    finishVideoPlayback();
    window.clearTimeout(previewTimer);
    return;
  }
  if (audioContext?.state === 'suspended') await audioContext.resume();
  const length = selectedLength();
  if (video) {
    await seekVideo(selectedStart());
    if (!video) return; // the file was replaced while the seek was pending
    scheduleFade(length);
    try {
      await video.play();
      previewButton.textContent = '■ Stop preview';
      animateVideoPlayhead();
      previewTimer = window.setTimeout(finishVideoPlayback, length * 1000);
    } catch {
      status.textContent = 'Your browser could not preview this video. Try another video format.';
    }
    return;
  }
  const source = audioContext.createBufferSource();
  const gain = audioContext.createGain();
  const now = audioContext.currentTime;
  const inSeconds = Math.min(Number(fadeIn.value), length / 2);
  const outSeconds = Math.min(Number(fadeOut.value), length / 2);
  gain.gain.setValueAtTime(inSeconds ? 0 : 1, now);
  if (inSeconds) gain.gain.linearRampToValueAtTime(1, now + inSeconds);
  if (outSeconds) gain.gain.setValueAtTime(1, now + Math.max(inSeconds, length - outSeconds));
  if (outSeconds) gain.gain.linearRampToValueAtTime(0, now + length);
  source.buffer = buffer;
  source.connect(gain).connect(audioContext.destination);
  source.start(0, selectedStart(), length);
  currentSource = source;
  const sourceStart = selectedStart();
  const startClock = audioContext.currentTime;
  playheadTime = sourceStart;
  const animateAudioPlayhead = () => {
    playheadTime = sourceStart + (audioContext.currentTime - startClock);
    drawWaveform();
    if (currentSource) animationFrame = window.requestAnimationFrame(animateAudioPlayhead);
  };
  animationFrame = window.requestAnimationFrame(animateAudioPlayhead);
  previewButton.textContent = '■ Stop preview';
  source.onended = () => {
    // Ignore the `ended` event of a source that was stopped after a newer preview started.
    if (currentSource !== source) return;
    currentSource = null; playheadTime = null; window.cancelAnimationFrame(animationFrame); drawWaveform(); previewButton.textContent = '▶ Preview clip';
  };
}

// Writes the 44-byte RIFF/WAVE header for 16-bit linear PCM into `view`.
// Shared by the audio and video exporters so both always produce identical headers.
function writeWavHeader(view, channels, sampleRate, frames) {
  const bytesPerFrame = channels * 2;
  const writeString = (offset, text) => { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)); };
  writeString(0, 'RIFF'); view.setUint32(4, 36 + frames * bytesPerFrame, true); writeString(8, 'WAVE');
  writeString(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * bytesPerFrame, true); view.setUint16(32, bytesPerFrame, true); view.setUint16(34, 16, true);
  writeString(36, 'data'); view.setUint32(40, frames * bytesPerFrame, true);
}

function toWav(bufferToWrite, start, seconds, fadeInSeconds, fadeOutSeconds) {
  const sampleRate = bufferToWrite.sampleRate;
  const channels = Math.min(2, bufferToWrite.numberOfChannels);
  const startFrame = Math.floor(start * sampleRate);
  // Never read past the end of the buffer: floating-point rounding in `start + seconds`
  // could otherwise repeat the last sample (or pad with silence) for a few trailing frames.
  const frames = Math.max(0, Math.min(Math.floor(seconds * sampleRate), bufferToWrite.length - startFrame));
  const bytesPerFrame = channels * 2;
  const view = new DataView(new ArrayBuffer(44 + frames * bytesPerFrame));
  writeWavHeader(view, channels, sampleRate, frames);
  const channelData = [];
  for (let channel = 0; channel < channels; channel++) channelData.push(bufferToWrite.getChannelData(channel));
  const fadeInFrames = Math.floor(Math.min(fadeInSeconds, seconds / 2) * sampleRate);
  const fadeOutFrames = Math.floor(Math.min(fadeOutSeconds, seconds / 2) * sampleRate);
  let offset = 44;
  for (let frame = 0; frame < frames; frame++) {
    let volume = 1;
    if (fadeInFrames && frame < fadeInFrames) volume = frame / fadeInFrames;
    if (fadeOutFrames && frame > frames - fadeOutFrames) volume = Math.min(volume, (frames - frame) / fadeOutFrames);
    for (let channel = 0; channel < channels; channel++) {
      const source = channelData[channel][startFrame + frame] || 0;
      view.setInt16(offset, Math.max(-1, Math.min(1, source * volume)) * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([view], { type: 'audio/wav' });
}

function saveBlob(blob, extension) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${selectedName}-chime.${extension}`;
  // Firefox and older Safari only honour `download` on anchors that are in the document.
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function exportVideoClip() {
  if (exporting) return;
  // createScriptProcessor is the only hard requirement: the WAV is assembled by hand below,
  // so MediaRecorder is not needed (requiring it wrongly blocked browsers without it).
  if (!audioContext || !audioContext.createScriptProcessor) {
    status.textContent = 'Video audio export is not supported in this browser. Try saving the video audio as an audio file first.';
    return;
  }
  // Stop any running preview first: its stop timer and playhead loop would otherwise fire
  // in the middle of the capture and pause the video / reset the fade gain.
  window.clearTimeout(previewTimer);
  finishVideoPlayback();
  exporting = true;
  previewButton.disabled = true;
  downloadButton.disabled = true;
  startOver.disabled = true;
  const seconds = selectedLength();
  const sampleRate = 22050;
  const channels = 1;
  const chunks = [];
  const sourceStep = audioContext.sampleRate / sampleRate;
  let sourceOffset = 0;
  let recording = false;
  let processor;
  let silent;
  status.textContent = `Capturing video audio… keep this page open for ${time(seconds)}.`;
  try {
    // Safari may keep the AudioContext suspended until resume() is called from a user
    // gesture; without this the script processor would capture pure silence.
    if (audioContext.state === 'suspended') await audioContext.resume();
    processor = audioContext.createScriptProcessor(4096, channels, channels);
    silent = audioContext.createGain();
    silent.gain.value = 0;
    videoGain.connect(processor);
    processor.connect(silent).connect(audioContext.destination);
    processor.onaudioprocess = (event) => {
      if (!recording) return;
      const left = event.inputBuffer.getChannelData(0);
      const right = event.inputBuffer.numberOfChannels > 1 ? event.inputBuffer.getChannelData(1) : left;
      const samples = [];
      for (let position = sourceOffset; position < left.length; position += sourceStep) {
        const index = Math.floor(position);
        samples.push((left[index] + right[index]) / 2);
      }
      sourceOffset = sourceOffset + Math.ceil((left.length - sourceOffset) / sourceStep) * sourceStep - left.length;
      chunks.push(Float32Array.from(samples));
    };
    await seekVideo(selectedStart());
    if (!video) throw new Error('Video is no longer loaded');
    scheduleFade(seconds);
    recording = true;
    await video.play();
    await new Promise((resolve, reject) => {
      previewTimer = window.setTimeout(resolve, seconds * 1000);
      video.addEventListener('error', reject, { once: true });
    });
    recording = false;
    video.pause();
    const frames = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const wav = new DataView(new ArrayBuffer(44 + frames * channels * 2));
    writeWavHeader(wav, channels, sampleRate, frames);
    let offset = 44;
    let chunkIndex = 0;
    let chunkStart = 0;
    for (let frame = 0; frame < frames; frame++) {
      while (chunkIndex < chunks.length - 1 && frame >= chunkStart + chunks[chunkIndex].length) {
        chunkStart += chunks[chunkIndex].length;
        chunkIndex++;
      }
      const sample = chunks[chunkIndex]?.[frame - chunkStart] || 0;
      wav.setInt16(offset, Math.max(-1, Math.min(1, sample)) * 0x7fff, true);
      offset += 2;
    }
    saveBlob(new Blob([wav], { type: 'audio/wav' }), 'wav');
    status.textContent = 'Saved! Use the iPhone steps below to add your sound.';
  } catch (error) {
    recording = false;
    console.error(error);
    status.textContent = 'The video could not be played or captured. Try another video format.';
  } finally {
    // Always release the nodes and re-enable the controls, even if cleanup itself fails.
    recording = false;
    if (processor) {
      processor.onaudioprocess = null;
      try { processor.disconnect(); } catch {}
    }
    if (silent) { try { silent.disconnect(); } catch {} }
    if (processor) { try { videoGain.disconnect(processor); } catch {} }
    exporting = false;
    previewButton.disabled = false;
    downloadButton.disabled = false;
    startOver.disabled = false;
    finishVideoPlayback();
  }
}

function downloadClip() {
  if (!totalDuration()) return;
  const length = Math.min(selectedLength(), totalDuration() - selectedStart());
  if (video) { exportVideoClip(); return; }
  status.textContent = 'Saving your sound…';
  downloadButton.disabled = true;
  window.setTimeout(() => {
    try {
      saveBlob(toWav(buffer, selectedStart(), length, Number(fadeIn.value), Number(fadeOut.value)), 'wav');
      status.textContent = 'Saved! Use the iPhone steps below to add your sound.';
    } catch (error) {
      console.error(error);
      status.textContent = 'This clip is too large to export in one file on this device. Try selecting a shorter section.';
    } finally { downloadButton.disabled = false; }
  }, 30);
}

function applyTimeField(field, type) {
  const parsed = parseTime(field.value);
  if (!Number.isFinite(parsed)) { refreshControls(); return; }
  if (type === 'start') startSlider.value = Math.min(parsed, Math.max(0, totalDuration() - selectedLength()));
  else lengthSlider.value = Math.min(Math.max(parsed, Number(lengthSlider.min)), totalDuration() - selectedStart());
  refreshControls();
}

input.addEventListener('change', (event) => loadFile(event.target.files[0]));
['dragenter', 'dragover'].forEach((name) => dropZone.addEventListener(name, (event) => { event.preventDefault(); dropZone.classList.add('dragging'); }));
['dragleave', 'drop'].forEach((name) => dropZone.addEventListener(name, (event) => { event.preventDefault(); dropZone.classList.remove('dragging'); }));
dropZone.addEventListener('drop', (event) => loadFile(event.dataTransfer.files[0]));
[startSlider, lengthSlider].forEach((slider) => slider.addEventListener('input', refreshControls));
canvas.addEventListener('click', (event) => {
  if (!totalDuration()) return;
  const bounds = canvas.getBoundingClientRect();
  const position = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
  startSlider.value = position * Math.max(0, totalDuration() - selectedLength());
  refreshControls();
});
canvas.addEventListener('keydown', (event) => {
  const max = Number(startSlider.max);
  // Arrow keys move 1s (10s with Shift), Page Up/Down move 10s, Home/End jump to either end.
  const jump = { ArrowLeft: -1, ArrowRight: 1, PageDown: -10, PageUp: 10 }[event.key];
  let next;
  if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = max;
  else if (jump) next = selectedStart() + (Math.abs(jump) === 1 && event.shiftKey ? jump * 10 : jump);
  else return;
  event.preventDefault();
  startSlider.value = Math.max(0, Math.min(max, next));
  refreshControls();
});
startTime.addEventListener('change', () => applyTimeField(startTime, 'start'));
lengthTime.addEventListener('change', () => applyTimeField(lengthTime, 'length'));
previewButton.addEventListener('click', playPreview);
downloadButton.addEventListener('click', downloadClip);
startOver.addEventListener('click', () => {
  if (exporting) return; // never tear down media while a video capture is running
  resetEditor();
  status.textContent = '';
});
let resizeFrame;
window.addEventListener('resize', () => {
  // Coalesce bursts of resize events into one redraw per frame and skip hidden canvases.
  if (resizeFrame) return;
  resizeFrame = window.requestAnimationFrame(() => {
    resizeFrame = null;
    if (!workspace.hidden) drawWaveform();
  });
});

