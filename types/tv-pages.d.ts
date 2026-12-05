// What the TV's pages give the scripts they load, for the type check only.

// i18n.js: a key's text in the page's language, else the English given.
declare function t(key: string, english: string, vars?: { [name: string]: unknown }): string;

// i18n.js: the page's language, as a code such as 'de' or 'pt-br'.
declare var I18N: { lang(): string } | undefined;
