'use strict';

const vm = require('node:vm');
const { readApplication } = require('./read_application.cjs');
new vm.Script(readApplication(), { filename: 'index.html scripts' });
console.log('Application scripts parse together in their HTML load order.');
