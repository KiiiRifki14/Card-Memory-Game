import { analyzeChessMatch } from './analyzer.js?v=4';

self.onmessage = ({ data }) => self.postMessage(analyzeChessMatch(data));
