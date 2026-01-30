const { ipcRenderer } = require('electron');
const fs = require('fs');
const path = require('path');

let mediaStream = null;
let audioStreamRef = null; // Keep reference to audio stream
let recording = false;
let recorderInterval = null;
let frames = []; // Array of file paths
let tempDir = '';
let audioRecorder = null;
let audioChunks = [];
let audioPath = null;

// Get temp dir from main
ipcRenderer.invoke('get-temp-dir').then(dir => {
    tempDir = dir;
});

const video = document.createElement('video');
video.style.display = 'none';
video.muted = true; // Mute to prevent feedback
document.body.appendChild(video);

const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d');

const recordBtn = document.getElementById('recordBtn');
const stopBtn = document.getElementById('stopBtn');
const fpsInput = document.getElementById('fps');
const statusSpan = document.getElementById('status');
const recordAudioCheckbox = document.getElementById('record-audio');
const audioSourceSelect = document.getElementById('audio-source');
const appListOptgroup = document.getElementById('app-list');

const resizeHandle = document.getElementById('resize-handle');
const controls = document.getElementById('controls');
const dimensionsDiv = document.getElementById('dimensions');

function updateDimensions() {
    dimensionsDiv.textContent = `${window.innerWidth} x ${window.innerHeight - 40}`;
}

window.addEventListener('resize', updateDimensions);
updateDimensions();

let isResizing = false;
let isDragging = false;
let startX, startY, startWidth, startHeight; // For resizing
let dragOffsetX, dragOffsetY; // For dragging

resizeHandle.addEventListener('mousedown', (e) => {
    isResizing = true;
    startX = e.screenX;
    startY = e.screenY;
    startWidth = window.outerWidth;
    startHeight = window.outerHeight;
    e.preventDefault();
});

controls.addEventListener('mousedown', (e) => {
    // Ignore if clicking buttons/inputs or the resize handle (though handle is outside controls div usually, but strictly speaking z-index handles it)
    if (['BUTTON', 'INPUT', 'LABEL'].includes(e.target.tagName)) return;
    
    isDragging = true;
    dragOffsetX = e.screenX - window.screenX;
    dragOffsetY = e.screenY - window.screenY;
});

window.addEventListener('mouseup', () => {
    isResizing = false;
    isDragging = false;
});

// Mouse through logic
window.addEventListener('mousemove', event => {
    // If resizing, we need to handle the resize and keep mouse events enabled
    if (isResizing) {
        const dx = event.screenX - startX;
        const dy = event.screenY - startY;
        window.resizeTo(startWidth + dx, startHeight + dy);
        return;
    }

    // If dragging
    if (isDragging) {
        let newX = event.screenX - dragOffsetX;
        let newY = event.screenY - dragOffsetY;
        
        if (event.ctrlKey) {
            const screen = window.screen;
            // availLeft/Top might be needed for multi-monitor, but availWidth/Height are dimensions
            // window.screen.availLeft is non-standard but usually 0 on primary.
            // Let's assume standard properties.
            
            // Adjust for screen position (if secondary monitor)
            // Note: window.screen.availLeft exists in Electron
            const minX = screen.availLeft || 0;
            const minY = screen.availTop || 0;
            const maxX = minX + screen.availWidth - window.outerWidth;
            const maxY = minY + screen.availHeight - window.outerHeight;
            
            newX = Math.max(minX, Math.min(newX, maxX));
            newY = Math.max(minY, Math.min(newY, maxY));
        }
        
        window.moveTo(newX, newY);
        return;
    }

    // Check if mouse is over controls
    const isOverControls = event.clientY > (window.innerHeight - 40); // Controls are at bottom 40px
    
    // Check if over resize handle
    // handle is 15x15 at bottom right
    const isOverHandle = (
        event.clientX >= window.innerWidth - 20 && // 20px tolerance
        event.clientY >= window.innerHeight - 20
    );
    
    if (isOverControls || isOverHandle) {
        ipcRenderer.send('set-ignore-mouse-events', false);
    } else {
        ipcRenderer.send('set-ignore-mouse-events', true, { forward: true });
    }
});

recordBtn.addEventListener('click', startRecording);
stopBtn.addEventListener('click', stopRecording);

// Populate audio sources
async function populateAudioSources() {
    try {
        // Clear existing app options
        appListOptgroup.innerHTML = '';
        appListOptgroup.label = "Audio Devices (FFmpeg)";
        
        // Get FFmpeg devices
        const devices = await ipcRenderer.invoke('get-audio-devices');
        
        devices.forEach(device => {
            const option = document.createElement('option');
            option.value = `ffmpeg:${device}`; // Prefix to distinguish
            option.textContent = device;
            appListOptgroup.appendChild(option);
        });
        
    } catch (e) {
        console.error('Error fetching sources:', e);
    }
}

// Audio Checkbox Handler
recordAudioCheckbox.addEventListener('change', () => {
    if (recordAudioCheckbox.checked) {
        audioSourceSelect.disabled = false;
        populateAudioSources();
    } else {
        audioSourceSelect.disabled = true;
    }
});

// Refresh sources on click if enabled
audioSourceSelect.addEventListener('mousedown', () => {
    if (!audioSourceSelect.disabled) {
        // We can't easily refresh while dropdown is opening, 
        // but we could try or just rely on the checkbox enable.
        // For now, let's just populate when enabled.
    }
});

async function startRecording() {
    if (recording) return;
    
    const fps = parseInt(fpsInput.value) || 15;
    const interval = 1000 / fps;
    const withAudio = recordAudioCheckbox.checked;
    const audioSourceId = audioSourceSelect.value;
    
    // Check if using FFmpeg
    const isFFmpeg = audioSourceId.startsWith('ffmpeg:');
    
    try {
        // Get available screens (for video)
        const sources = await ipcRenderer.invoke('get-sources');
        // Find screen source (usually first one or one named "Entire Screen" or "Screen 1")
        // For now assume first source is the screen we want to record (same as before)
        // Ideally we should filter for type: 'screen' but get-sources returns mixed.
        // In main.js we request ['screen', 'window'].
        // Usually screens come first?
        
        const screenSource = sources.find(s => s.name === 'Entire Screen' || s.name.startsWith('Screen')) || sources[0];
        
        const videoConstraints = {
            mandatory: {
                chromeMediaSource: 'desktop',
                chromeMediaSourceId: screenSource.id,
                minWidth: 1280,
                maxWidth: 4000,
                minHeight: 720,
                maxHeight: 4000
            }
        };
        
        let audioStreamToRecord = null;
        let appStream = null;
        
        // Always get video stream first (Screen)
        const vidStream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: videoConstraints
        });
        mediaStream = vidStream;

        if (withAudio) {
            if (isFFmpeg) {
                // Start FFmpeg recording
                const deviceName = audioSourceId.replace('ffmpeg:', '');
                audioPath = await ipcRenderer.invoke('start-ffmpeg-recording', deviceName);
            } else {
                // Browser API Logic
                 try {
                    let audioConstraints = {
                        audio: {
                            mandatory: {
                                chromeMediaSource: 'desktop'
                            }
                        },
                        video: {
                            mandatory: {
                                chromeMediaSource: 'desktop'
                            }
                        }
                    };

                    if (audioSourceId !== 'system') {
                        audioConstraints.audio.mandatory.chromeMediaSourceId = audioSourceId;
                        audioConstraints.video.mandatory.chromeMediaSourceId = audioSourceId;
                    }

                    audioConstraints.video.mandatory.maxWidth = 100;
                    audioConstraints.video.mandatory.maxHeight = 100;
                    
                    const audStream = await navigator.mediaDevices.getUserMedia(audioConstraints);
                    audioStreamRef = audStream; // Keep global ref
                    
                    const audioTracks = audStream.getAudioTracks();
                    if (audioTracks.length > 0) {
                        const audioMix = new MediaStream(audioTracks);
                        let options = { mimeType: 'audio/webm' };
                        if (!MediaRecorder.isTypeSupported(options.mimeType)) options = undefined;
                        
                        audioRecorder = options ? new MediaRecorder(audioMix, options) : new MediaRecorder(audioMix);
                        audioChunks = [];
                        audioRecorder.ondataavailable = e => {
                            if (e.data.size > 0) audioChunks.push(e.data);
                        };
                        audioRecorder.start();
                    }
                } catch (e) {
                    console.error("Browser Audio Error:", e);
                    statusSpan.textContent = 'Audio Error: ' + e.message;
                }
            }
        }
        
        video.srcObject = mediaStream;
        video.play();
        
        recording = true;
        recordBtn.disabled = true;
        stopBtn.disabled = false;
        fpsInput.disabled = true;
        recordAudioCheckbox.disabled = true;
        audioSourceSelect.disabled = true;
        statusSpan.textContent = 'Recording...';
        frames = [];
        
        // Wait a bit for video to start
        setTimeout(() => {
            recorderInterval = setInterval(captureFrame, interval);
        }, 100);
        
    } catch (e) {
        console.error('Error starting recording:', e);
        statusSpan.textContent = 'Error: ' + e.message;
        recording = false;
    }
}

function captureFrame() {
    if (!recording) return;
    
    // Calculate crop area
    // window.screenX/Y are coordinates on the screen
    // We need to account for DPI (devicePixelRatio)
    
    const scale = window.devicePixelRatio;
    
    // The captured video is full screen resolution (usually physical pixels or logical? Electron captures full resolution)
    // Usually getUserMedia stream size matches the screen resolution.
    
    const videoWidth = video.videoWidth;
    const videoHeight = video.videoHeight;
    
    // Window bounds
    const winBounds = {
        x: window.screenX,
        y: window.screenY,
        w: window.innerWidth,
        h: window.innerHeight - 40 // Exclude controls height
    };
    
    // We might need to map logical pixels to video pixels
    // Assuming video is 1:1 with screen pixels?
    // Often video is scaled.
    // Let's assume simple case for now. 
    // If HiDPI, screenX might be logical, video might be physical.
    // We might need to multiply by scale.
    
    // Adjust logic if coordinates are off.
    
    canvas.width = winBounds.w * scale;
    canvas.height = winBounds.h * scale;
    
    // Draw cropped image
    // drawImage(image, sx, sy, sWidth, sHeight, dx, dy, dWidth, dHeight)
    // We crop FROM the video
    
    ctx.drawImage(video, 
        winBounds.x * scale, winBounds.y * scale, 
        winBounds.w * scale, winBounds.h * scale, 
        0, 0, 
        winBounds.w * scale, winBounds.h * scale
    );
    
    // Get image data
    const url = canvas.toDataURL('image/jpeg', 0.8);
    const data = url.replace(/^data:image\/jpeg;base64,/, "");
    
    const filename = `frame_${Date.now()}.jpg`;
    const filePath = path.join(tempDir, filename);
    
    fs.writeFile(filePath, data, 'base64', (err) => {
        if (err) console.error(err);
        else frames.push(filePath);
    });
}

function stopRecording() {
    recording = false;
    clearInterval(recorderInterval);
    
    const finish = () => {
        if (mediaStream) {
            mediaStream.getTracks().forEach(track => track.stop());
        }
        
        // Stop audio stream reference
        if (audioStreamRef) {
            audioStreamRef.getTracks().forEach(track => track.stop());
            audioStreamRef = null;
        }

        if (audioRecorder && audioRecorder.stream) {
             audioRecorder.stream.getTracks().forEach(track => track.stop());
        }

        recordBtn.disabled = false;
        stopBtn.disabled = true;
        fpsInput.disabled = false;
        recordAudioCheckbox.disabled = false;
        if (recordAudioCheckbox.checked) audioSourceSelect.disabled = false;
        
        statusSpan.textContent = 'Processing...';
        
        // Tell main process we are done
        const fps = parseInt(fpsInput.value) || 15;
        ipcRenderer.invoke('recording-finished', { frames, fps, audioPath });
    };

    if (audioRecorder && audioRecorder.state !== 'inactive') {
        audioRecorder.stop();
        audioRecorder.onstop = async () => {
            const blob = new Blob(audioChunks, { type: 'audio/webm' });
            const buffer = Buffer.from(await blob.arrayBuffer());
            audioPath = path.join(tempDir, `audio_${Date.now()}.webm`);
            fs.writeFileSync(audioPath, buffer);
            finish();
        };
    } else {
        // If FFmpeg, stop it
        if (audioSourceSelect.value && audioSourceSelect.value.startsWith('ffmpeg:')) {
             ipcRenderer.invoke('stop-ffmpeg-recording').then(() => {
                 finish();
             });
        } else {
             audioPath = null;
             finish();
        }
    }
}
