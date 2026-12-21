// Loaded by start.ps1. MagicMirror reopens its window whenever it's closed, which is right
// for a mirror on a wall but not on a PC. This makes the X button (or Alt+F4) quit instead.
const { app } = require("electron");

app.on("window-all-closed", () => app.exit(0));
