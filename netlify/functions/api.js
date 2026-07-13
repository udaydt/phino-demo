const serverless = require('serverless-http');
const { app } = require('../../app');

// binary: proxied call recordings (audio/*) must be base64-encoded on Netlify
module.exports.handler = serverless(app, { binary: ['audio/*', 'application/octet-stream'] });
