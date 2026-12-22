/** Decimais no padrão brasileiro, para que os tamanhos não misturem "5.2 GB" e "5,2 GB". */
export const decimalPt = (value: number, digits = 1) => value.toFixed(digits).replace('.', ',');

export const formatGb = (value: number) => `${decimalPt(value)} GB`;

export const countLabel = (count: number, singular: string, plural: string) => `${count} ${count === 1 ? singular : plural}`;

/** "2026-12-21" → "21/12/2026", sem passar por Date para não mudar o dia pelo fuso. */
export const formatDayPt = (day: string) => day.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1');
