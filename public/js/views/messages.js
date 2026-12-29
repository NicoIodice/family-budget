// What the message says after something is saved: what it was, and what it was related to.
import { t } from '../i18n.js';

/** One thing that was related, such as "Owner: Ana". Nothing when there is none. */
export const related = (label, value) => value && `${t(label)}: ${value}`;
/** For a form that adds or, with an item, changes. kind is one of "created" in the texts. */
export const savedMessage = (item, kind, name, ...relations) => [t(item ? 'changed' : `created.${kind}`, { name }), ...relations.filter(Boolean)];
export const removedMessage = (name) => t('removed', { name });
