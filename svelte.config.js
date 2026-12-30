import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

export default {
  preprocess: vitePreprocess(),
  // Лише руни: синтаксис Svelte 4 (export let, $:, класичні stores) у проєкті заборонений.
  compilerOptions: {
    runes: true,
  },
};
