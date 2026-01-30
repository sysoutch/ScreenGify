const { app, BrowserWindow, ipcMain, dialog, screen, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { v4: uuidv4 } = require('uuid');
const { spawn } = require('child_process');

let recorderWindow;
let editorWindow;
let ffmpegProcess = null;

// Temp directory for storing frames
const tempDir = path.join(os.tmpdir(), 'screengify-clone-frames');
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir);
}

function createRecorderWindow() {
  recorderWindow = new BrowserWindow({
    width: 800,
    height: 600,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      enableRemoteModule: true // Note: Remote is deprecated in newer Electron, but we'll use IPC
    }
  });

  recorderWindow.loadFile('recorder.html');
  // recorderWindow.webContents.openDevTools({ mode: 'detach' });

  recorderWindow.on('closed', () => {
    recorderWindow = null;
    if (!editorWindow) {
      app.quit();
    }
  });
}

function createEditorWindow() {
  editorWindow = new BrowserWindow({
    width: 1000,
    height: 800,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  editorWindow.loadFile('editor.html');
  // editorWindow.webContents.openDevTools();

  editorWindow.on('closed', () => {
    editorWindow = null;
    if (!recorderWindow) {
      app.quit();
    }
  });
}

app.whenReady().then(() => {
  createRecorderWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createRecorderWindow();
  }
});

// IPC Handlers

// Recorder finished recording
ipcMain.handle('recording-finished', async (event, data) => {
  // data = { frames: [], fps: 15 }
  
  if (recorderWindow) {
      recorderWindow.close();
  }
  createEditorWindow();
  
  // Wait for editor to load then send data
  editorWindow.webContents.once('did-finish-load', () => {
    editorWindow.webContents.send('load-frames', data);
  });
});

// Open save dialog
ipcMain.handle('save-file', async (event, buffer, options) => {
  const filters = options && options.filters ? options.filters : [{ name: 'GIF', extensions: ['gif'] }];
  
  const { filePath } = await dialog.showSaveDialog({
    filters: filters
  });

  if (filePath) {
    fs.writeFileSync(filePath, buffer);
    return true;
  }
  return false;
});

// Get save path dialog
ipcMain.handle('get-save-path', async (event, options) => {
  const filters = options && options.filters ? options.filters : [];
  
  const { filePath } = await dialog.showSaveDialog({
    filters: filters
  });

  return filePath || null;
});

// Open file dialog
ipcMain.handle('open-file', async (event, options) => {
    const filters = options && options.filters ? options.filters : [];
    const { filePaths } = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: filters
    });

    if (filePaths && filePaths.length > 0) {
        return {
            path: filePaths[0],
            data: fs.readFileSync(filePaths[0])
        };
    }
    return null;
});

ipcMain.on('restart-recorder', () => {
    if (editorWindow) {
        editorWindow.close();
    }
    createRecorderWindow();
});

// Helper to get temp dir
ipcMain.handle('get-temp-dir', () => {
    return tempDir;
});

// Get desktop sources
ipcMain.handle('get-sources', async () => {
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
  // Return only necessary info to avoid serialization issues with nativeImage
  return sources.map(source => ({
    id: source.id,
    name: source.name
  }));
});

// Get FFmpeg Audio Devices
ipcMain.handle('get-audio-devices', async () => {
    return new Promise((resolve) => {
        const p = spawn('ffmpeg', ['-list_devices', 'true', '-f', 'dshow', '-i', 'dummy']);
        let output = '';
        p.stderr.on('data', (data) => {
            output += data.toString();
        });
        p.on('close', () => {
            // Parse output
            const lines = output.split('\n');
            const devices = [];
            let inAudio = false;
            
            lines.forEach(line => {
                if (line.includes('(audio)')) {
                    const match = line.match(/"([^"]+)"/);
                    if (match) {
                        devices.push(match[1]);
                    }
                }
            });
            resolve(devices);
        });
        p.on('error', (err) => {
             console.error("FFmpeg error:", err);
             resolve([]);
        });
    });
});

// Start FFmpeg Recording
ipcMain.handle('start-ffmpeg-recording', async (event, deviceName) => {
    const filename = `audio_${Date.now()}.webm`;
    const outputPath = path.join(tempDir, filename);
    
    // Kill existing
    if (ffmpegProcess) {
        try { ffmpegProcess.kill(); } catch(e){}
    }
    
    // Start FFmpeg
    // ffmpeg -f dshow -i audio="Device Name" -vn -c:a libopus -b:a 128k -y "path"
    ffmpegProcess = spawn('ffmpeg', [
        '-f', 'dshow',
        '-i', `audio=${deviceName}`,
        '-vn',
        '-c:a', 'libopus', 
        '-b:a', '128k',
        '-y', outputPath
    ]);
    
    ffmpegProcess.stderr.on('data', (data) => {
        console.log(`FFmpeg Audio: ${data}`);
    });
    
    return outputPath;
});

// Stop FFmpeg Recording
ipcMain.handle('stop-ffmpeg-recording', () => {
    return new Promise((resolve) => {
        if (ffmpegProcess) {
            const proc = ffmpegProcess;
            ffmpegProcess = null; // Clear immediately
            
            proc.on('close', () => {
                resolve();
            });
            
            // On Windows, SIGINT (Ctrl+C) allows FFmpeg to finalize the file properly.
            // .kill() (SIGTERM/SIGKILL) corrupts the file.
            // Node's kill() on Windows is somewhat forceful.
            // We can try sending 'q' to stdin first.
            
            if (proc.stdin && !proc.stdin.destroyed) {
                try {
                    proc.stdin.write('q');
                } catch(e) {
                    console.error("Failed to write q to stdin", e);
                    proc.kill('SIGINT');
                }
            } else {
                 proc.kill('SIGINT');
            }
        } else {
            resolve();
        }
    });
});

// Ignore mouse events
ipcMain.on('set-ignore-mouse-events', (event, ignore, options) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) {
        win.setIgnoreMouseEvents(ignore, options);
    }
});
