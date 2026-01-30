const { ipcRenderer, shell } = require('electron');
const GIF = require('gif.js/dist/gif');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

let frames = [];
let fps = 15;
let currentFrameIndex = 0;
let selectedIndices = new Set();
let isPlaying = false;
let playInterval = null;
let currentAudioPath = null;
let audioElement = new Audio();

const previewImage = document.getElementById('preview-image');
const timeline = document.getElementById('timeline');
const saveBtn = document.getElementById('saveBtn');
const newBtn = document.getElementById('newBtn');
const deleteBtn = document.getElementById('deleteBtn');
const statusDiv = document.getElementById('status');

// Export Options UI
const optionsBtn = document.getElementById('optionsBtn');
const optionsPopup = document.getElementById('options-popup');
const exportTypeSelect = document.getElementById('export-type');
const exportQualitySelect = document.getElementById('export-quality');
const encoderGroup = document.getElementById('encoder-group');
const exportEncoderSelect = document.getElementById('export-encoder');

// Project & Playback UI
const saveProjectBtn = document.getElementById('saveProjectBtn');
const loadProjectBtn = document.getElementById('loadProjectBtn');
const btnFirst = document.getElementById('btnFirst');
const btnPrev = document.getElementById('btnPrev');
const btnPlayPause = document.getElementById('btnPlayPause');
const btnNext = document.getElementById('btnNext');
const btnLast = document.getElementById('btnLast');
const playSpeedInput = document.getElementById('play-speed');
const playLoopCheckbox = document.getElementById('play-loop');

// Toggle popup
optionsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    optionsPopup.classList.toggle('hidden');
});

// Close popup when clicking outside
window.addEventListener('click', (e) => {
    if (!optionsPopup.classList.contains('hidden') && 
        !optionsPopup.contains(e.target) && 
        e.target !== optionsBtn) {
        optionsPopup.classList.add('hidden');
    }
});

optionsPopup.addEventListener('click', (e) => {
    e.stopPropagation();
});

// Export Type Change Listener
exportTypeSelect.addEventListener('change', () => {
    if (exportTypeSelect.value === 'mp4') {
        encoderGroup.style.display = 'flex';
    } else {
        encoderGroup.style.display = 'none';
    }
});

// Playback Speed Change Listener
playSpeedInput.addEventListener('change', () => {
    if (isPlaying) {
        // Restart to apply new speed
        startPlay();
    }
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
    // Ctrl+I: Invert Selection
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        
        if (frames.length === 0) return;
        
        const newSelection = new Set();
        for (let i = 0; i < frames.length; i++) {
            if (!selectedIndices.has(i)) {
                newSelection.add(i);
            }
        }
        
        selectedIndices = newSelection;
        updateSelectionVisuals();
    }
});


ipcRenderer.on('load-frames', (event, data) => {
    frames = data.frames;
    fps = data.fps || 15;
    currentAudioPath = data.audioPath || null;
    
    if (currentAudioPath) {
        audioElement.src = currentAudioPath;
        audioElement.load();
    } else {
        audioElement.src = '';
    }
    
    if (frames.length > 0) {
        currentFrameIndex = 0;
        selectedIndices.clear();
        selectedIndices.add(0);
        renderTimeline();
        updatePreview();
    }
});

newBtn.addEventListener('click', () => {
    stopPlay();
    ipcRenderer.send('restart-recorder');
});

function handleFrameClick(index, ctrl, shift) {
    if (shift) {
        // Range selection
        const start = currentFrameIndex;
        const end = index;
        const low = Math.min(start, end);
        const high = Math.max(start, end);
        
        if (!ctrl) selectedIndices.clear();
        
        for (let i = low; i <= high; i++) {
            selectedIndices.add(i);
        }
        currentFrameIndex = index;
    } else if (ctrl) {
        // Toggle selection
        if (selectedIndices.has(index)) {
            selectedIndices.delete(index);
        } else {
            selectedIndices.add(index);
        }
        currentFrameIndex = index;
    } else {
        // Single selection
        selectedIndices.clear();
        selectedIndices.add(index);
        currentFrameIndex = index;
    }
    
    updatePreview();
    updateSelectionVisuals();
}

deleteBtn.addEventListener('click', () => {
    if (frames.length === 0 || selectedIndices.size === 0) return;
    
    stopPlay();
    
    // Convert set to array and sort descending to remove safely
    const indicesToRemove = Array.from(selectedIndices).sort((a, b) => b - a);
    
    indicesToRemove.forEach(index => {
        const frame = frames[index];
        if (frame && typeof frame === 'string' && !frame.startsWith('data:')) {
            try {
                fs.unlinkSync(frame); 
            } catch (e) {
                console.error('Error deleting frame file:', e);
            }
        }
        frames.splice(index, 1);
    });
    
    selectedIndices.clear();
    
    if (frames.length === 0) {
        currentFrameIndex = 0;
        previewImage.src = '';
        renderTimeline();
        return;
    }
    
    // Adjust currentFrameIndex
    if (currentFrameIndex >= frames.length) {
        currentFrameIndex = frames.length - 1;
    }
    
    selectedIndices.add(currentFrameIndex);
    renderTimeline();
    updatePreview();
});

// Helper to check 7zip
async function check7z() {
    return new Promise((resolve, reject) => {
        const p = spawn('7z', ['--help']); // Check availability
        p.on('error', () => reject());
        p.on('close', () => resolve());
    });
}

// Save Project (7z Archive or Zip)
saveProjectBtn.addEventListener('click', async () => {
    if (frames.length === 0) return;
    statusDiv.textContent = 'Checking 7z...';
    
    let use7z = false;
    try {
        await check7z();
        use7z = true;
    } catch (e) {
        // 7z not found
    }
    
    if (!use7z) {
        const choice = confirm("7-Zip (7z) was not found.\n\nClick OK to download 7-Zip/NanaZip (Recommended).\nClick Cancel to save as standard ZIP (slower, larger file).");
        if (choice) {
            // Open download page
            shell.openExternal('https://www.7-zip.org/'); 
            // Or NanaZip microsoft store link? 7-zip.org is standard.
            statusDiv.textContent = 'Please install 7-Zip';
            return;
        }
        // Fallback to standard zip
    }
    
    statusDiv.textContent = 'Preparing Project...';
    
    try {
        const filePath = await ipcRenderer.invoke('get-save-path', {
            filters: [{ name: 'ScreenGify Project', extensions: ['scrgify'] }]
        });
        
        if (!filePath) {
            statusDiv.textContent = 'Save Cancelled';
            return;
        }

        const tempDir = await ipcRenderer.invoke('get-temp-dir');
        const buildDir = path.join(tempDir, `build_${Date.now()}`);
        if (!fs.existsSync(buildDir)) fs.mkdirSync(buildDir);
        
        const imagesDir = path.join(buildDir, 'images');
        if (!fs.existsSync(imagesDir)) fs.mkdirSync(imagesDir);
        
        const projectFrames = [];
        let projectAudioPath = null;
        
        // Copy Audio if exists
        if (currentAudioPath && fs.existsSync(currentAudioPath)) {
            const audioFileName = 'audio.webm';
            const destAudio = path.join(buildDir, audioFileName);
            fs.copyFileSync(currentAudioPath, destAudio);
            projectAudioPath = audioFileName;
        }
        
        // Copy/Write images
        for (let i = 0; i < frames.length; i++) {
            const frame = frames[i];
            const fileName = `frame_${i}.jpg`;
            const destPath = path.join(imagesDir, fileName);
            const relativePath = `images/${fileName}`;
            
            if (typeof frame === 'string' && !frame.startsWith('data:')) {
                fs.copyFileSync(frame, destPath);
            } else if (frame.startsWith('data:')) {
                const base64Data = frame.replace(/^data:image\/jpeg;base64,/, "");
                fs.writeFileSync(destPath, base64Data, 'base64');
            }
            projectFrames.push(relativePath);
        }
        
        // Write JSON
        const projectData = { fps: fps, frames: projectFrames, audioPath: projectAudioPath };
        fs.writeFileSync(path.join(buildDir, 'project.json'), JSON.stringify(projectData, null, 2));
        
        if (use7z) {
            statusDiv.textContent = 'Compressing (Ultra)...';
            console.log("saving 7zip at", filePath);
            await new Promise((resolve, reject) => {
                const p = spawn('7z', ['a', '-t7z', '-mx=9', filePath, '.'], { cwd: buildDir });
                
                p.stdout.on('data', (data) => console.log(`7z: ${data}`));
                p.stderr.on('data', (data) => console.error(`7z err: ${data}`));
                
                p.on('error', reject);
                p.on('close', (code) => {
                    if (code === 0) resolve();
                    else reject(new Error(`7z exited with code ${code}`));
                });
            });
        } else {
            statusDiv.textContent = 'Compressing (Standard Zip)...';
            // Use PowerShell (Windows) or Zip (Mac/Linux)
            if (process.platform === 'win32') {
                await new Promise((resolve, reject) => {
                    // PowerShell Compress-Archive
                    // Paths must be absolute for PowerShell
                    const source = path.join(buildDir, '*');
                    const dest = filePath;
                    
                    const psCommand = `Compress-Archive -Path '${source}' -DestinationPath '${dest}' -Force`;
                    const p = spawn('powershell', ['-Command', psCommand]);
                    
                    p.on('error', reject);
                    p.on('close', (code) => {
                        if (code === 0) resolve();
                        else reject(new Error(`PowerShell zip failed code ${code}`));
                    });
                });
            } else {
                // Mac/Linux
                await new Promise((resolve, reject) => {
                    const p = spawn('zip', ['-r', filePath, '.'], { cwd: buildDir });
                    p.on('error', reject);
                    p.on('close', (code) => {
                        if (code === 0) resolve();
                        else reject(new Error(`zip exited with code ${code}`));
                    });
                });
            }
        }
        
        // Verify file creation
        if (fs.existsSync(filePath)) {
            const stats = fs.statSync(filePath);
            if (stats.size > 0) {
                statusDiv.textContent = `Saved: ${path.basename(filePath)}`;
            } else {
                statusDiv.textContent = 'Error: Created file is empty';
            }
        } else {
            statusDiv.textContent = 'Error: File was not created';
        }
        
        // Cleanup build dir
        try { fs.rmSync(buildDir, { recursive: true, force: true }); } catch(e){}
        
    } catch (e) {
        console.error(e);
        statusDiv.textContent = 'Error: ' + e.message;
    }
});

// Load Project (7z Archive)
loadProjectBtn.addEventListener('click', async () => {
    stopPlay();
    
    try {
        const result = await ipcRenderer.invoke('open-file', {
            filters: [{ name: 'ScreenGify Project', extensions: ['scrgify'] }]
        });
        
        if (!result) return;
        
        const filePath = result.path;
        statusDiv.textContent = 'Loading...';
        
        // Try parsing as JSON first (Legacy support)
        try {
            const textDecoder = new TextDecoder('utf-8');
            const jsonData = JSON.parse(textDecoder.decode(result.data));
            if (jsonData.frames) {
                // It's a legacy JSON file
                loadLegacyProject(jsonData, path.dirname(filePath));
                return;
            }
        } catch (e) {
            // Not a simple JSON, assume Archive
        }
        
        let use7z = false;
        try {
            await check7z();
            use7z = true;
        } catch (e) {
            // 7z not found, try fallback if it is a zip
        }
        
        statusDiv.textContent = 'Extracting...';
        const tempDir = await ipcRenderer.invoke('get-temp-dir');
        const extractDir = path.join(tempDir, `extract_${Date.now()}`);
        if (!fs.existsSync(extractDir)) fs.mkdirSync(extractDir);
        
        if (use7z) {
            // Use 7z (Handles 7z and Zip)
            await new Promise((resolve, reject) => {
                const p = spawn('7z', ['x', filePath, `-o${extractDir}`, '-y']);
                p.on('error', reject);
                p.on('close', (code) => {
                    if (code === 0) resolve();
                    else reject(new Error(`7z extract failed code ${code}`));
                });
            });
        } else {
            // Fallback extraction (Zip only)
            if (process.platform === 'win32') {
                await new Promise((resolve, reject) => {
                    const psCommand = `Expand-Archive -Path '${filePath}' -DestinationPath '${extractDir}' -Force`;
                    const p = spawn('powershell', ['-Command', psCommand]);
                    p.on('error', reject);
                    p.on('close', (code) => {
                        if (code === 0) resolve();
                        else reject(new Error(`PowerShell unzip failed code ${code}. If this is a 7z archive, please install 7-Zip.`));
                    });
                });
            } else {
                await new Promise((resolve, reject) => {
                    const p = spawn('unzip', ['-o', filePath, '-d', extractDir]);
                    p.on('error', reject);
                    p.on('close', (code) => {
                        if (code === 0) resolve();
                        else reject(new Error(`unzip failed code ${code}. If this is a 7z archive, please install 7-Zip.`));
                    });
                });
            }
        }
        
        const jsonPath = path.join(extractDir, 'project.json');
        if (fs.existsSync(jsonPath)) {
            const projectData = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
            
            // Resolve paths to extracted dir
            const resolvedFrames = projectData.frames.map(relPath => {
                return path.join(extractDir, relPath);
            });
            
            frames = resolvedFrames;
            fps = projectData.fps || 15;
            
            // Handle audio
            currentAudioPath = null;
            if (projectData.audioPath) {
                const absAudioPath = path.join(extractDir, projectData.audioPath);
                if (fs.existsSync(absAudioPath)) {
                    currentAudioPath = absAudioPath;
                    audioElement.src = currentAudioPath;
                    audioElement.load();
                }
            } else {
                audioElement.src = '';
            }
            
            currentFrameIndex = 0;
            selectedIndices.clear();
            selectedIndices.add(0);
            renderTimeline();
            updatePreview();
            statusDiv.textContent = 'Project Loaded!';
        } else {
            statusDiv.textContent = 'Invalid Project (No JSON)';
        }
        
    } catch (e) {
        console.error(e);
        statusDiv.textContent = 'Error: ' + e.message;
    }
});

function loadLegacyProject(projectData, projectDir) {
    if (projectData.frames && Array.isArray(projectData.frames)) {
        const resolvedFrames = [];
        for (const relPath of projectData.frames) {
            if (relPath.startsWith('data:')) {
                resolvedFrames.push(relPath);
            } else {
                const absPath = path.join(projectDir, relPath);
                if (fs.existsSync(absPath)) resolvedFrames.push(absPath);
            }
        }
        frames = resolvedFrames;
        fps = projectData.fps || 15;
        currentAudioPath = null; // No audio in legacy
        audioElement.src = '';
        
        currentFrameIndex = 0;
        selectedIndices.clear();
        selectedIndices.add(0);
        renderTimeline();
        updatePreview();
        statusDiv.textContent = 'Legacy Project Loaded!';
    }
}

// Playback Logic
btnPlayPause.addEventListener('click', togglePlay);
btnFirst.addEventListener('click', () => goToFrame(0));
btnLast.addEventListener('click', () => goToFrame(frames.length - 1));
btnPrev.addEventListener('click', () => stepFrame(-1));
btnNext.addEventListener('click', () => stepFrame(1));

function togglePlay() {
    if (isPlaying) {
        stopPlay();
    } else {
        startPlay();
    }
}

function startPlay() {
    if (frames.length === 0) return;
    isPlaying = true;
    btnPlayPause.textContent = 'Pause';
    
    // Clear interval if exists to restart with correct speed
    if (playInterval) clearInterval(playInterval);
    
    // If at end, jump to start or selected frame
    if (currentFrameIndex >= frames.length - 1) {
        if (selectedIndices.size > 0) {
            currentFrameIndex = Math.min(...selectedIndices);
        } else {
            currentFrameIndex = 0;
        }
    }
    
    updatePreview(); // Show initial frame immediately
    
    // Sync audio if present
    if (currentAudioPath) {
        audioElement.currentTime = currentFrameIndex / fps;
        // Adjust play rate if speed != 1
        const speed = parseFloat(playSpeedInput.value) || 1;
        audioElement.playbackRate = speed;
        audioElement.play().catch(e => console.error("Audio play failed:", e));
    }
    
    // Calculate interval based on speed
    const speed = parseFloat(playSpeedInput.value) || 1;
    const interval = Math.max(10, 1000 / (fps * speed)); // Min interval 10ms
    
    playInterval = setInterval(() => {
        currentFrameIndex++;
        if (currentFrameIndex >= frames.length) {
            if (playLoopCheckbox.checked) {
                // Loop to selected frame or 0
                if (selectedIndices.size > 0) {
                    currentFrameIndex = Math.min(...selectedIndices);
                } else {
                    currentFrameIndex = 0;
                }
                
                // Loop audio
                if (currentAudioPath) {
                    audioElement.currentTime = currentFrameIndex / fps;
                    if (audioElement.paused) audioElement.play();
                }
                
            } else {
                currentFrameIndex = frames.length - 1;
                stopPlay();
                return;
            }
        }
        updatePreview();
        updateSelectionVisuals();
    }, interval);
}

function stopPlay() {
    isPlaying = false;
    btnPlayPause.textContent = 'Play';
    if (playInterval) clearInterval(playInterval);
    playInterval = null;
    
    if (currentAudioPath) {
        audioElement.pause();
    }
}

function goToFrame(index) {
    stopPlay();
    if (frames.length === 0) return;
    currentFrameIndex = Math.max(0, Math.min(index, frames.length - 1));
    selectedIndices.clear();
    selectedIndices.add(currentFrameIndex);
    updatePreview();
    updateSelectionVisuals();
}

function stepFrame(dir) {
    stopPlay();
    if (frames.length === 0) return;
    let newIndex = currentFrameIndex + dir;
    if (newIndex < 0) newIndex = frames.length - 1;
    if (newIndex >= frames.length) newIndex = 0;
    currentFrameIndex = newIndex;
    selectedIndices.clear();
    selectedIndices.add(currentFrameIndex);
    updatePreview();
    updateSelectionVisuals();
}


// Helper to load image
const loadImage = (src) => {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
    });
};

saveBtn.addEventListener('click', async () => {
    if (frames.length === 0) return;
    
    stopPlay();
    saveBtn.disabled = true;
    
    const type = exportTypeSelect.value;
    const quality = parseInt(exportQualitySelect.value);
    const encoder = exportEncoderSelect.value;
    
    if (type === 'gif') {
        await saveGIF(quality);
    } else if (type === 'mp4') {
        if (encoder === 'ffmpeg') {
            await saveFFmpeg(quality);
        } else {
            await saveMP4(quality);
        }
    }
});

async function saveGIF(quality) {
    statusDiv.textContent = 'Rendering GIF...';
    
    try {
        statusDiv.textContent = 'Preparing...';
        
        const firstImg = await loadImage(frames[0]);
        
        const gif = new GIF({
            workers: 4,
            quality: quality, // Use selected quality
            width: firstImg.width,
            height: firstImg.height,
            workerScript: 'gif.worker.js'
        });
        
        const delay = 1000 / fps;
        
        gif.addFrame(firstImg, { delay: delay });
        statusDiv.textContent = `Adding frame 1/${frames.length}`;
        
        for (let i = 1; i < frames.length; i++) {
            const img = await loadImage(frames[i]);
            gif.addFrame(img, { delay: delay });
            statusDiv.textContent = `Adding frame ${i + 1}/${frames.length}`;
        }
        
        statusDiv.textContent = 'Encoding GIF...';
        
        gif.on('finished', (blob) => {
            statusDiv.textContent = 'Saving...';
            
            const reader = new FileReader();
            reader.onload = () => {
                const buffer = Buffer.from(reader.result);
                ipcRenderer.invoke('save-file', buffer, {
                     filters: [{ name: 'GIF', extensions: ['gif'] }]
                }).then(saved => {
                    statusDiv.textContent = saved ? 'Saved!' : 'Cancelled';
                    saveBtn.disabled = false;
                });
            };
            reader.readAsArrayBuffer(blob);
        });
        
        gif.render();
        
    } catch (e) {
        console.error(e);
        statusDiv.textContent = 'Error: ' + e.message;
        saveBtn.disabled = false;
    }
}

async function saveMP4(quality) {
    // Note: Browser MediaRecorder might not support audio mix easily from file
    // We will skip audio here or just warn.
    // Implementing client-side mixing is hard without Web Audio API.
    
    statusDiv.textContent = 'Preparing Video...';
    
    try {
        const firstImg = await loadImage(frames[0]);
        const canvas = document.createElement('canvas');
        canvas.width = firstImg.width;
        canvas.height = firstImg.height;
        const ctx = canvas.getContext('2d');
        
        // Map quality to bitrate
        let bitsPerSecond = 2500000;
        if (quality <= 5) bitsPerSecond = 8000000;
        else if (quality >= 15) bitsPerSecond = 1000000;
        
        const stream = canvas.captureStream(fps);
        
        // If audio exists, we could try to add it, but sync is tricky with canvas stream.
        // Simplified: Video only for browser export.
        
        const recorder = new MediaRecorder(stream, {
            mimeType: 'video/webm;codecs=vp9',
            videoBitsPerSecond: bitsPerSecond
        });
        
        const chunks = [];
        recorder.ondataavailable = e => chunks.push(e.data);
        recorder.start();
        
        const delay = 1000 / fps;
        
        for (let i = 0; i < frames.length; i++) {
            statusDiv.textContent = `Recording frame ${i + 1}/${frames.length}`;
            const img = await loadImage(frames[i]);
            ctx.drawImage(img, 0, 0);
            await new Promise(r => setTimeout(r, delay));
        }
        
        recorder.stop();
        
        await new Promise(resolve => {
            recorder.onstop = resolve;
        });
        
        const blob = new Blob(chunks, { type: 'video/webm' });
        
        statusDiv.textContent = 'Saving...';
        const reader = new FileReader();
        reader.onload = () => {
            const buffer = Buffer.from(reader.result);
            ipcRenderer.invoke('save-file', buffer, {
                filters: [{ name: 'MP4 Video', extensions: ['mp4'] }] 
            }).then(saved => {
                statusDiv.textContent = saved ? 'Saved!' : 'Cancelled';
                saveBtn.disabled = false;
            });
        };
        reader.readAsArrayBuffer(blob);
        
    } catch (e) {
        console.error(e);
        statusDiv.textContent = 'Error: ' + e.message;
        saveBtn.disabled = false;
    }
}

async function saveFFmpeg(quality) {
    statusDiv.textContent = 'Checking FFmpeg...';
    
    // Check ffmpeg
    try {
        await new Promise((resolve, reject) => {
            const p = spawn('ffmpeg', ['-version']);
            p.on('error', reject);
            p.on('close', (code) => {
                if (code === 0) resolve();
                else reject(new Error('ffmpeg check failed'));
            });
        });
    } catch (e) {
        alert('FFmpeg not found in system PATH. Please install FFmpeg or use Browser encoder.');
        statusDiv.textContent = 'FFmpeg missing';
        saveBtn.disabled = false;
        return;
    }
    
    try {
        const filePath = await ipcRenderer.invoke('get-save-path', {
            filters: [{ name: 'MP4 Video', extensions: ['mp4'] }]
        });
        
        if (!filePath) {
            statusDiv.textContent = 'Save Cancelled';
            saveBtn.disabled = false;
            return;
        }
        
        statusDiv.textContent = 'Preparing FFmpeg input...';
        
        // Create input.txt
        const tempDir = await ipcRenderer.invoke('get-temp-dir');
        const listFile = path.join(tempDir, `list_${Date.now()}.txt`);
        
        const duration = 1 / fps;
        let fileContent = '';
        
        for (const frame of frames) {
            // Normalize path for ffmpeg: use / instead of \ to avoid escape issues on Windows
            let safePath = frame.replace(/\\/g, '/');
            // Escape single quotes
            safePath = safePath.replace(/'/g, "'\\''");
            
            fileContent += `file '${safePath}'\n`;
            fileContent += `duration ${duration}\n`;
        }
        // Repeat last frame
        let lastFrame = frames[frames.length-1].replace(/\\/g, '/');
        lastFrame = lastFrame.replace(/'/g, "'\\''");
        fileContent += `file '${lastFrame}'\n`;
        
        fs.writeFileSync(listFile, fileContent);
        
        statusDiv.textContent = 'Encoding with FFmpeg...';
        
        // Quality mapping (Lower CRF is better)
        // 1 (Ultra) -> 12 (Very high quality)
        // 5 (High) -> 17 (Visually lossless)
        // 10 (Normal) -> 22 (Good default)
        // 20 (Low) -> 28
        // 30+ -> 35
        let crf = 22;
        if (quality <= 1) crf = 12;
        else if (quality <= 5) crf = 17;
        else if (quality >= 20) crf = 28;
        if (quality >= 30) crf = 35;
        
        const args = [
            '-f', 'concat',
            '-safe', '0',
            '-i', listFile
        ];
        
        // Add Audio Input if exists
        let mapArgs = [];
        if (currentAudioPath && fs.existsSync(currentAudioPath)) {
            args.push('-i', currentAudioPath);
            // Map video from input 0, audio from input 1
            mapArgs = ['-map', '0:v', '-map', '1:a', '-shortest']; 
            // -shortest stops encoding when one stream ends (usually video if audio is longer)
        } else {
            // No audio, default map
        }
        
        args.push(
            '-c:v', 'libx264',
            '-preset', 'slow', // Better compression/quality trade-off
            '-pix_fmt', 'yuv420p',
            '-crf', crf.toString(),
            '-y' // overwrite
        );
        
        if (mapArgs.length > 0) {
            args.push(...mapArgs);
        }
        
        args.push(filePath);
        
        await new Promise((resolve, reject) => {
            const p = spawn('ffmpeg', args);
            
            p.stderr.on('data', (data) => {
                console.log(`ffmpeg: ${data}`);
            });
            
            p.on('error', reject);
            p.on('close', (code) => {
                if (code === 0) resolve();
                else reject(new Error(`ffmpeg exited with code ${code}`));
            });
        });
        
        // Cleanup
        try { fs.unlinkSync(listFile); } catch(e){}
        
        statusDiv.textContent = 'Saved!';
        saveBtn.disabled = false;
        
    } catch (e) {
        console.error(e);
        statusDiv.textContent = 'Error: ' + e.message;
        saveBtn.disabled = false;
    }
}

function updatePreview() {
    if (frames.length > 0) {
        previewImage.src = frames[currentFrameIndex];
        
        // Update scroll view only (classes handled by updateSelectionVisuals or renderTimeline)
        // Actually renderTimeline rebuilds everything, updateSelectionVisuals toggles classes.
        // updatePreview handles image src and scroll.
        
        const thumbs = document.querySelectorAll('.frame-container'); // Changed selector
        if (thumbs[currentFrameIndex]) {
            thumbs[currentFrameIndex].scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'center' });
        }
    } else {
        previewImage.src = '';
    }
    updateSelectionVisuals(); // Ensure visuals sync
}

function updateSelectionVisuals() {
    const thumbs = document.querySelectorAll('.frame-thumb');
    thumbs.forEach((t, i) => {
        if (i === currentFrameIndex) {
            t.classList.add('active');
        } else {
            t.classList.remove('active');
        }
        
        if (selectedIndices.has(i)) {
            t.classList.add('selected');
        } else {
            t.classList.remove('selected');
        }
    });
}

function renderTimeline() {
    timeline.innerHTML = '';
    frames.forEach((frame, index) => {
        const container = document.createElement('div');
        container.className = 'frame-container';
        
        const num = document.createElement('span');
        num.className = 'frame-number';
        num.textContent = index + 1;
        
        const img = document.createElement('img');
        img.src = frame;
        img.className = 'frame-thumb';
        
        if (index === currentFrameIndex) img.classList.add('active');
        if (selectedIndices.has(index)) img.classList.add('selected');
        
        img.addEventListener('click', (e) => {
            stopPlay();
            handleFrameClick(index, e.ctrlKey, e.shiftKey);
        });
        
        container.appendChild(num);
        container.appendChild(img);
        timeline.appendChild(container);
    });
}
