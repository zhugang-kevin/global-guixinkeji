'use strict';

module.exports = [
  {
    id: 'audit-refresh',
    type: 'weekly',
    weekday: 1,
    time: '07:30',
    timeZone: 'Asia/Shanghai',
    offsetMinutes: 480,
    commands: [
      { command: 'node', args: ['tools/dorjea-audit-agent.js'] }
    ]
  },
  {
    id: 'finance-weekly',
    type: 'weekly',
    weekday: 1,
    time: '08:00',
    timeZone: 'Asia/Shanghai',
    offsetMinutes: 480,
    commands: [
      { command: 'node', args: ['tools/dorjea-finance-weekly.js'] }
    ]
  },
  {
    id: 'monitor-weekly',
    type: 'weekly',
    weekday: 1,
    time: '08:30',
    timeZone: 'Asia/Shanghai',
    offsetMinutes: 480,
    commands: [
      { command: 'node', args: ['tools/dorjea-monitor.js'] }
    ]
  },
  {
    id: 'continuous-monitor',
    type: 'interval',
    intervalMinutes: 360,
    commands: [
      { command: 'node', args: ['tools/dorjea-continuous-monitor.js'] }
    ]
  }
];
