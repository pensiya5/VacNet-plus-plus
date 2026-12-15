import type { Locale } from './messages';

type Answers = Readonly<Record<string, { positive: string; negative: string }>>;

export const originalLegacyCopy: Record<Locale, { watch: string; reviewed: string; next: string; answers: Answers }> = {
  en: {
    watch: 'Watch with sound.',
    reviewed: 'clips reviewed', next: 'Continue',
    answers: {
      aim: { positive: 'Aim assist', negative: 'No aim assist' },
      wall: { positive: 'Wallhack', negative: 'No wallhack' },
      movement: { positive: 'Auto bunny hop', negative: 'No auto bunny hop' },
      bot: { positive: 'Bot', negative: 'Not a bot' },
    },
  },
  ru: {
    watch: 'Посмотрите клип со звуком.',
    reviewed: 'клипов проверено', next: 'Далее',
    answers: {
      aim: { positive: 'Помощь с прицелом', negative: 'Без помощи с прицелом' },
      wall: { positive: 'Воллхак', negative: 'Без воллхака' },
      movement: { positive: 'Автораспрыжка', negative: 'Без автораспрыжки' },
      bot: { positive: 'Бот', negative: 'Не бот' },
    },
  },
  es: {
    watch: 'Mira el clip con sonido.',
    reviewed: 'clips revisados', next: 'Continuar',
    answers: {
      aim: { positive: 'Asistencia de mira', negative: 'Sin asistencia de mira' },
      wall: { positive: 'Visión tras paredes', negative: 'Sin visión tras paredes' },
      movement: { positive: 'Saltos automáticos', negative: 'Sin saltos automáticos' },
      bot: { positive: 'Bot', negative: 'No es un bot' },
    },
  },
  de: {
    watch: 'Sieh dir den Clip mit Ton an.',
    reviewed: 'Clips geprüft', next: 'Weiter',
    answers: {
      aim: { positive: 'Zielhilfe', negative: 'Keine Zielhilfe' },
      wall: { positive: 'Wallhack', negative: 'Kein Wallhack' },
      movement: { positive: 'Auto-Bunnyhop', negative: 'Kein Auto-Bunnyhop' },
      bot: { positive: 'Bot', negative: 'Kein Bot' },
    },
  },
  'pt-BR': {
    watch: 'Assista ao clipe com som.',
    reviewed: 'clipes analisados', next: 'Continuar',
    answers: {
      aim: { positive: 'Assistência de mira', negative: 'Sem assistência de mira' },
      wall: { positive: 'Wallhack', negative: 'Sem wallhack' },
      movement: { positive: 'Pulos automáticos', negative: 'Sem pulos automáticos' },
      bot: { positive: 'Bot', negative: 'Não é bot' },
    },
  },
  'zh-CN': {
    watch: '请打开声音观看片段。',
    reviewed: '个片段已审查', next: '继续',
    answers: {
      aim: { positive: '辅助瞄准', negative: '无辅助瞄准' },
      wall: { positive: '透视', negative: '无透视' },
      movement: { positive: '自动连跳', negative: '无自动连跳' },
      bot: { positive: '机器人', negative: '非机器人' },
    },
  },
};
