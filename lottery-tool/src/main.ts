// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import { LotteryApp } from './ui/app';

function bootstrap(): void {
  const root = document.getElementById('app');
  if (!root) {
    throw new Error('Missing #app mount element.');
  }
  const app = new LotteryApp(root);
  void app.init();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
