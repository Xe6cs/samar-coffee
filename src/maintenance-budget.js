'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const budget = new AsyncLocalStorage();

function expired() {
  return Object.assign(new Error('Maintenance budget exhausted'), { code: 'maintenance_budget_exceeded' });
}

function remaining() {
  const deadline = budget.getStore();
  return deadline === undefined ? Infinity : Math.max(0, deadline - Date.now());
}

function timeFor(max) {
  const ms = Math.min(max, remaining());
  if (ms < 1) throw expired();
  return ms;
}

module.exports = { run: (deadline, fn) => budget.run(deadline, fn), remaining, timeFor, expired };
