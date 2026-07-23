const path = require('path');
const express = require('express');
const { app, DEMO_MODE } = require('./app');

const PORT = process.env.PORT || 3210;

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => {
  console.log(`CallBean running at http://localhost:${PORT}${DEMO_MODE ? '  (DEMO MODE — set the SARVAM_* keys in .env for live calls)' : ''}`);
});
