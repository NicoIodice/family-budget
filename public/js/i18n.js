export const translations = {
  'pt-PT': {
    appName: 'Orçamento Familiar',
    tabs: {
      home: 'Início',
      overview: 'Visão Geral',
      charts: 'Gráficos',
      monthly: 'Despesas Mensais',
      car: 'Carro',
      previous: 'Despesas Anteriores',
      settings: 'Configurações',
    },
    about: {
      overview: 'Receitas, despesas e dinheiro disponível, mês a mês.',
      charts: 'Evolução e comparação das receitas e despesas.',
      monthly: 'Supermercado, água, luz, gás e outras contas do mês.',
      car: 'Combustível, manutenção, impostos e alertas.',
      previous: 'Os valores do ano anterior, para comparar.',
      settings: 'Membros da família e aspeto da aplicação.',
    },
    navigation: 'Navegação principal',
    language: 'Idioma',
    toggleTheme: 'Alternar entre modo claro e escuro',
    welcome: 'O dinheiro da família, num só lugar.',
    today: 'Data atual',
    year: 'Ano',
    trend: 'Tendência de dinheiro disponível',
    summary: 'Resumo',
    revenues: 'Receitas',
    expenses: 'Despesas',
    available: 'Dinheiro disponível',
    availableHint: 'Receitas menos despesas. As poupanças contam como despesa.',
    total: 'Total do ano',
    average: 'Média mensal',
    family: 'Família',
    memberHint: 'Só as linhas atribuídas a {name}. As partilhadas aparecem na tabela da família.',
    noLines: 'Ainda não há linhas atribuídas a {name} em {year}.',
    assignLink: 'Atribuir linhas',
    noData: 'Ainda não há dados.',
    noDataHint: 'Importe os ficheiros Excel com "npm run import".',
    soon: 'Em construção',
    soonHint: 'Esta página será adicionada numa próxima versão.',
    members: 'Membros da família',
    membersHint: 'Cada membro tem a sua própria tabela na Visão Geral.',
    noMembers: 'Ainda não há membros.',
    name: 'Nome',
    add: 'Adicionar',
    edit: 'Editar',
    remove: 'Remover',
    save: 'Guardar',
    cancel: 'Cancelar',
    confirmRemove: 'Remover {name}? As linhas atribuídas passam a ser partilhadas.',
    owners: 'Atribuição de linhas',
    ownersHint: 'Escolha a quem pertence cada receita e despesa. Aplica-se a todos os anos.',
    shared: 'Partilhada',
    design: 'Aspeto',
    theme: 'Modo',
    themes: { light: 'Claro', dark: 'Escuro', system: 'Do sistema' },
    accent: 'Cor',
    accents: { teal: 'Verde-azulado', blue: 'Azul', violet: 'Violeta', rose: 'Rosa' },
    errors: {
      offline: 'Sem ligação à aplicação. Confirme que o servidor está a correr.',
      serverError: 'Ocorreu um erro ao ler ou guardar os dados. Veja a consola do servidor.',
      invalidName: 'Escreva um nome com um máximo de 40 caracteres.',
      duplicateName: 'Já existe um membro com esse nome.',
      memberNotFound: 'Esse membro já não existe. Atualize a página.',
      yearNotFound: 'Não há dados para esse ano.',
    },
  },
  en: {
    appName: 'Family Budget',
    tabs: {
      home: 'Home',
      overview: 'Overview',
      charts: 'Charts',
      monthly: 'Monthly Expenses',
      car: 'Car',
      previous: 'Previous Expenses',
      settings: 'Settings',
    },
    about: {
      overview: 'Revenues, expenses and available money, month by month.',
      charts: 'How revenues and expenses evolve and compare.',
      monthly: 'Groceries, water, electricity, gas and other monthly bills.',
      car: 'Fuel, maintenance, taxes and alerts.',
      previous: 'The values of the previous year, to compare.',
      settings: 'Family members and the look of the application.',
    },
    navigation: 'Main navigation',
    language: 'Language',
    toggleTheme: 'Switch between light and dark mode',
    welcome: 'The family money, in one place.',
    today: 'Current date',
    year: 'Year',
    trend: 'Available money trend',
    summary: 'Summary',
    revenues: 'Revenues',
    expenses: 'Expenses',
    available: 'Available money',
    availableHint: 'Revenues minus expenses. Savings count as an expense.',
    total: 'Year total',
    average: 'Monthly average',
    family: 'Family',
    memberHint: 'Only the lines assigned to {name}. Shared lines are in the family table.',
    noLines: 'No lines are assigned to {name} in {year} yet.',
    assignLink: 'Assign lines',
    noData: 'There is no data yet.',
    noDataHint: 'Import the Excel files with "npm run import".',
    soon: 'Under construction',
    soonHint: 'This page will be added in a future version.',
    members: 'Family members',
    membersHint: 'Each member has their own table in the Overview.',
    noMembers: 'There are no members yet.',
    name: 'Name',
    add: 'Add',
    edit: 'Edit',
    remove: 'Remove',
    save: 'Save',
    cancel: 'Cancel',
    confirmRemove: 'Remove {name}? Their lines become shared.',
    owners: 'Line ownership',
    ownersHint: 'Choose who each revenue and expense belongs to. This applies to every year.',
    shared: 'Shared',
    design: 'Appearance',
    theme: 'Mode',
    themes: { light: 'Light', dark: 'Dark', system: 'System' },
    accent: 'Colour',
    accents: { teal: 'Teal', blue: 'Blue', violet: 'Violet', rose: 'Rose' },
    errors: {
      offline: 'The application cannot be reached. Check that the server is running.',
      serverError: 'The data could not be read or saved. See the server console.',
      invalidName: 'Enter a name of up to 40 characters.',
      duplicateName: 'There is already a member with that name.',
      memberNotFound: 'That member no longer exists. Refresh the page.',
      yearNotFound: 'There is no data for that year.',
    },
  },
};

let language = 'pt-PT';

export function setLanguage(value) {
  language = Object.hasOwn(translations, value) ? value : 'pt-PT';
}

const lookup = (key) => key.split('.').reduce((node, part) => node?.[part], translations[language]);

/** Translates a key such as "tabs.home" and fills in placeholders such as {name}. */
export function t(key, values = {}) {
  const text = lookup(key);
  if (typeof text !== 'string') return key;
  return text.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '');
}

/** Message for an error thrown by the API. */
export const errorText = (error) => (lookup(`errors.${error.message}`) ? t(`errors.${error.message}`) : t('errors.serverError'));

// Always group thousands: by default pt-PT writes 1940,00 but 10 940,00.
const number = (options) => new Intl.NumberFormat(language, { useGrouping: 'always', ...options });

export const formatNumber = (value) =>
  (value === null ? '–' : number({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value));
export const formatMoney = (value, digits = 2) =>
  (value === null ? '–' : number({ style: 'currency', currency: 'EUR', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value));
export const formatDate = (date) => new Intl.DateTimeFormat(language, { dateStyle: 'full' }).format(date);
export const monthName = (month, style = 'short') =>
  new Intl.DateTimeFormat(language, { month: style }).format(new Date(2026, month, 1)).replace('.', '');
