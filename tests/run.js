#!/usr/bin/env node
'use strict';

console.log('Flip 7 自动化单元测试');
console.log('═'.repeat(50));

// 按顺序加载所有测试文件
require('./tc02-deck.test');
require('./tc03-seats.test');
require('./tc04-bust.test');
require('./tc05-sc.test');
require('./tc06-scoring.test');
require('./tc07-freeze.test');
require('./tc08-f3.test');
require('./tc09-f3chain.test');
require('./tc10-flip7.test');
require('./tc11-winner.test');
require('./tc12-newgame.test');
require('./tc12-leaveroom.test');
require('./tc13-edge.test');

// 打印汇总
require('./helpers/assert').summary();
