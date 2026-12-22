// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import qrcode from '../../vendor/qrcode.mjs';
import type { DrawRecord } from '../core/types';

export const DEFAULT_QR_MAX_PER_PAGE = 18;
export const DEFAULT_QR_MAX_BYTES = 900;

export interface QrResultPage {
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly startRound: number;
  readonly endRound: number;
  readonly text: string;
  readonly byteLength: number;
}

const utf8Encoder = new TextEncoder();

function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).length;
}

function ensureUtf8Mode(): void {
  // qrcode-generator 2.0.4 defaults to charCode & 0xff (Latin-1 only),
  // which corrupts Chinese characters and emojis unless overridden with UTF-8.
  qrcode.stringToBytes = (s: string): number[] => Array.from(utf8Encoder.encode(s));
}

function formatRecordLine(record: DrawRecord): string {
  return `${record.round}.${record.drawerName}→${record.giftName}(${record.donorName})`;
}

/**
 * Splits lottery result records into scannable plain-text QR code pages.
 * Each page stays within `maxPerPage` entries and `maxBytes` UTF-8 bytes
 * so error correction level 'M' stays crisp on meeting-room big screens.
 */
export function buildResultQrPages(
  title: string,
  records: readonly DrawRecord[],
  maxPerPage: number = DEFAULT_QR_MAX_PER_PAGE,
  maxBytes: number = DEFAULT_QR_MAX_BYTES,
): QrResultPage[] {
  if (records.length === 0) return [];

  const cleanTitle = title.trim() || '礼物交换';
  // Reserve generous header room (e.g. "【标题】抽奖结果(99/99)\n")
  const headerReserve = utf8ByteLength(`【${cleanTitle}】抽奖结果(99/99)\n`);
  const bodyBudget = Math.max(200, maxBytes - headerReserve);

  const chunks: { startRound: number; endRound: number; lines: string[] }[] = [];
  let currentLines: string[] = [];
  let currentBytes = 0;
  let startRound = records[0]!.round;
  let lastRound = startRound;

  for (const rec of records) {
    const line = formatRecordLine(rec);
    const lineBytes = utf8ByteLength(`${line}\n`);

    const wouldExceedCount = currentLines.length >= maxPerPage;
    const wouldExceedBytes =
      currentLines.length > 0 && currentBytes + lineBytes > bodyBudget;

    if (wouldExceedCount || wouldExceedBytes) {
      chunks.push({ startRound, endRound: lastRound, lines: currentLines });
      currentLines = [];
      currentBytes = 0;
      startRound = rec.round;
    }

    currentLines.push(line);
    currentBytes += lineBytes;
    lastRound = rec.round;
  }

  if (currentLines.length > 0) {
    chunks.push({ startRound, endRound: lastRound, lines: currentLines });
  }

  const totalPages = chunks.length;
  return chunks.map((chunk, idx) => {
    const header =
      totalPages > 1
        ? `【${cleanTitle}】抽奖结果(${idx + 1}/${totalPages})`
        : `【${cleanTitle}】抽奖结果`;
    const text = `${header}\n${chunk.lines.join('\n')}`;
    return {
      pageIndex: idx,
      totalPages,
      startRound: chunk.startRound,
      endRound: chunk.endRound,
      text,
      byteLength: utf8ByteLength(text),
    };
  });
}

/**
 * Renders a crisp high-contrast QR code (level M) with a white quiet zone onto a canvas.
 */
export function renderQrToCanvas(
  canvas: HTMLCanvasElement,
  text: string,
  sizePx = 280,
): void {
  ensureUtf8Mode();
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();

  const moduleCount = qr.getModuleCount();
  const quietModules = 4;
  const totalModules = moduleCount + quietModules * 2;
  const cellSize = Math.max(2, Math.floor(sizePx / totalModules));
  const actualSize = totalModules * cellSize;

  canvas.width = actualSize;
  canvas.height = actualSize;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, actualSize, actualSize);

  ctx.fillStyle = '#103b2a';
  for (let row = 0; row < moduleCount; row += 1) {
    for (let col = 0; col < moduleCount; col += 1) {
      if (qr.isDark(row, col)) {
        ctx.fillRect(
          (col + quietModules) * cellSize,
          (row + quietModules) * cellSize,
          cellSize,
          cellSize,
        );
      }
    }
  }
}
