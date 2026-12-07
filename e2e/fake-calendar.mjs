#!/usr/bin/env node
// Stand-in for desk-agent-calendar in tests: one event at FAKE_START (ISO).
const start = new Date(process.env.FAKE_START)
console.log(JSON.stringify([
  { id: 'e1', title: 'Standup ~R', start: start.toISOString(), end: new Date(start.getTime() + 900000).toISOString(), allDay: false, calendar: 'Work', status: 'accepted' },
]))
