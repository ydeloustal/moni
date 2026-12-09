/**
 * Real Tesseract output (web, 2000 px, fra) for a crumpled Carrefour Market receipt photographed on
 * a keyboard: total 16,54 € paid by card on 05/12/2026. The store logo and the date are unreadable.
 * Two passes: `single` (one-column layout) and `auto` (automatic layout). Backslashes removed.
 */
import type { TextLine } from '../../receipt';

type Row = [string, [number, number, number, number], number];
const lines = (rows: Row[]): TextLine[] =>
  rows.map(([text, box, confidence]) => ({ text, box, confidence }));

export const single = lines([
  ['eu «6', [557, 307, 221, 55], 0.29],
  [';   TROvE', [427, 367, 165, 37], 0.08],
  ['Tel: te 4 72.17,00.', [430, 380, 363, 63], 0.28],
  ['DU LUNDI AU SA', [304, 454, 268, 49], 0.79],
  ['LE DIMANCH   MEDI DE 8h00 y 21h00', [303, 478, 635, 54], 0.6],
  ['E DE 9h00-4 21h00.', [501, 504, 325, 49], 0.64],
  ['TVA  DESCRIPTION         âTE « Pu      HCNTANT TTC', [238, 556, 819, 70], 0.68],
  ['/ 150. MOUCHOIR 2PL Ts              02 69C/', [254, 650, 808, 60], 0.5],
  ['6 2005 CORDON BLEU:P .           1,66!', [251, 696, 811, 52], 0.31],
  ['6 #2006 TARTELETT FRA. /          0,85', [250, 738, 800, 47], 0.51],
  ["6. x2X100G' HACHE AUIBF            2,696", [250, 782, 798, 45], 0.45],
  ['6 3006 X34 TRANCHE H               0,89€', [249, 825, 799, 45], 0.7],
  ['6 .#3306 HERGUEZ X6     |         3,290', [249, 868, 799, 44], 0.63],
  ['6 «41256 CREME. DESSE           0,75', [248, 911, 801, 43], 0.68],
  ['/ 6, #BRK 1L JUS: ABC-HUL               1,390', [232, 955, 818, 43], 0.28],
  ['6 «MINI BATON BERGER                    2,450', [250, 999, 801, 42], 0.7],
  ['6 14/5006 TABOULE Pou                 1,99€', [251, 1043, 800, 60], 0.52],
  ['0 RTICLES     TOTAL A A PAVER             16,54,', [237, 1101, 800, 71], 0.41],
  ['Accccqapasser TSIIE ee FO ASS ER raie Ferrer rdc', [229, 1187, 826, 26], 0],
  ['NET', [294, 1220, 400, 43], 0.19],
  ['CB X SANS CONTACT  EUR         he 546', [224, 1230, 804, 123], 0.48],
  ['- TVA,          ! Hors Taxe', [517, 1343, 484, 60], 0.79],
  ['59     0,83          115,02', [351, 1429, 701, 60], 0.8],
  ['mu     0,12         | 07', [284, 1479, 769, 76], 0.51],
  ['gs          Mass', [642, 1545, 416, 75], 0.33],
  ['ar Se “ont  09/02/0008  % 22: a,', [371, 1572, 739, 186], 0.33],
]);

export const auto = lines([
  ['Car sages  « $', [557, 307, 221, 55], 0.4],
  ['Tel”: 04736,78117 00.', [427, 390, 388, 53], 0.24],
  ['DU LUNDI AUXS', [304, 454, 249, 43], 0.59],
  ['LE DIMANCH  te', [303, 474, 269, 69], 0.73],
  ['MEDI DE ShQ     hoû', [575, 478, 363, 38], 0.63],
  ['E DE 9h00-& 21h00  ‘', [501, 489, 379, 64], 0.28],
  ['TVA DESCRIPT TON         âTE « Pu      HÉNTANT TTC', [242, 561, 815, 65], 0.63],
  ['/ 150. MOUCHOIR 2PL Ts             02 69C/', [254, 650, 808, 60], 0.5],
  ['6 2005 CORDON BLEU:P .           1,66!', [251, 696, 811, 52], 0.31],
  ['6 #2006 TARTELETT FRA. /          0,85', [250, 738, 800, 47], 0.51],
  ["6. x2X100G' HACHE AUIBF            2,696", [250, 782, 798, 45], 0.45],
  ['6 3006 X34 TRANCHE H               0,89€', [249, 825, 799, 45], 0.7],
  ['6 .#3306 HERGUEZ X6     |         3,290', [249, 868, 799, 44], 0.63],
  ['6 «41256 CREME. DESSE           0,75', [248, 911, 801, 43], 0.68],
  ['/ 6, #BRK 1L JUS: ABC-HUL               1,390', [232, 955, 818, 43], 0.28],
  ['6 «MINI BATON BERGER                    2,450', [250, 999, 801, 42], 0.7],
  ['6 14/5006 TABOULE Pou                 1,99€', [237, 1043, 814, 60], 0.52],
  ['“a ARTICLE(S)     Tor A à PAVER             16,54Ç', [237, 1101, 800, 98], 0.42],
  ['Sn 4 ee AS OR ES Se aie tort', [229, 1187, 826, 45], 0.19],
  ['CB x SANS CONTACT EUR         16,546', [224, 1238, 806, 115], 0.68],
  ['- TVA,        ! Hors Taxe', [517, 1343, 484, 43], 0.63],
  ['Los          115,0', [351, 1429, 701, 60], 0.28],
  ['v)   AE 0,12       | 0,57', [362, 1491, 691, 64], 0.4],
  ['|  € N     115,59', [367, 1539, 691, 81], 0.31],
  ['de 029  ooobs  * osyan/20e5   Ne: 22: a,', [374, 1581, 736, 121], 0.13],
  ['& erci dé voyre visite:  af', [387, 1686, 572, 95], 0.26],
]);
