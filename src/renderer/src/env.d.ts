import type { NucleusApi } from '../../shared/api';

declare global {
  interface Window {
    readonly nucleus: NucleusApi;
  }
}

export {};
