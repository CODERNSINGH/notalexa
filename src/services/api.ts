import type { NotalexaAPI } from '../../shared/ipc';

declare global {
  interface Window { notalexa: NotalexaAPI }
}

export const api: NotalexaAPI = window.notalexa;
