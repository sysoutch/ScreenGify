# ScreenGify

![ScreenGify Recorder](screen_recorder.png)

A simple Screen to Gif and MP4 tool built with Electron, allowing you to record your screen and edit the results before saving them as a GIF or MP4.

If someone tells you this looks familiar and reminds them of another screen recording tool, don't believe them, it's not true. It's fake news, FAKE NEWS!
ScreenGify absolutely has nothing in common with ScreenToGif! Well maybe the name is a bit similar and the tool itself does the exact same thing as the other one. But the GUI is completely different cause we are using dark colors instead of a light theme.

## Features

- **Recorder**: Transparent, resizable overlay to record any region of your screen.
- **Editor**: Preview your recording frame-by-frame, delete unwanted frames, and manage your recording.
- **GIF Export**: Save your recordings as high-quality GIF files using `gif.js`.
- **Audio Support**: (Experimental) Optional audio recording support via FFmpeg.
- **Cross-Platform**: Built with Electron, designed to run on Windows, macOS, and Linux (Primary development/testing on Windows).

## Prerequisites

- [Node.js](https://nodejs.org/) (Recommended: Latest LTS)
- [FFmpeg](https://ffmpeg.org/) (Optional, required for audio recording features)

## Installation

1. Clone the repository:
   ```bash
   git clone https://github.com/sysoutch/ScreenGify.git
   cd ScreenGify
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

## Usage

### Development

To start the application in development mode:

```bash
npm start
```

### Recording

1. Launch the application.
2. Position and resize the transparent recorder window over the area you wish to capture.
3. Click the **Record** button to start capturing frames.
4. Click **Stop** when finished. The Editor window will open automatically with your recorded frames.

### Editing and Exporting

1. In the Editor window, you can scrub through the recorded frames.
2. Delete specific frames if necessary.
3. Click **Save** to encode and export your recording as a GIF file.

## Building for Production

To package the application for your current platform:

```bash
# To create a distributable installer (e.g., .exe for Windows)
npm run dist

# To package the app without creating an installer
npm run pack
```

## Technologies Used

- [Electron](https://www.electronjs.org/) - Desktop application framework
- [gif.js](https://jnordberg.github.io/gif.js/) - JavaScript GIF encoder
- [Node.js](https://nodejs.org/) - Runtime environment
- [FFmpeg](https://ffmpeg.org/) - Multimedia framework for audio capture

## License

This project is licensed under the ISC License - see the [package.json](package.json) file for details.
