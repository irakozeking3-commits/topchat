'use strict';
const { generateVapidKeys } = require('../lib/webpush'); const k = generateVapidKeys();
console.log('Add these to your environment (keep the private key secret):\nVAPID_PUBLIC_KEY=' + k.publicKey + '\nVAPID_PRIVATE_KEY=' + k.privateKey + '\nVAPID_SUBJECT=mailto:you@yourdomain.com');
