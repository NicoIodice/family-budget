// The picture of a member, a property or a vehicle, with a popup where it is chosen, changed or removed on its own.
import { api } from '../api.js';
import { h } from '../dom.js';
import { errorText, t } from '../i18n.js';
import { actionIcon } from '../icons.js';
import { createDialog } from '../popups.js';
import { button } from './forms.js';

const LARGEST = 800; // pixels of the longest side, enough for the popup
const QUALITY = 0.85;

/** Makes a photo smaller before it is sent, as a JPEG without where or when it was taken. */
async function shrink(file) {
  let bitmap;
  try {
    bitmap = await window.createImageBitmap(file);
  } catch {
    throw new Error('invalidPicture');
  }
  const scale = Math.min(1, LARGEST / Math.max(bitmap.width, bitmap.height));
  const canvas = h('canvas', { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
  const drawing = canvas.getContext('2d');
  drawing.fillStyle = '#fff'; // what is transparent would be black
  drawing.fillRect(0, 0, canvas.width, canvas.height);
  drawing.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', QUALITY);
}

/** The address has the version, so that a new picture is never shown as the old one. */
export const pictureOf = (list, id, { pictures }) => pictures[list][id] && `/api/images/${list}/${id}/${pictures[list][id]}`;

function openPicture(list, { id, name }, { state, change }) {
  const address = pictureOf(list, id, state);
  const { dialog, close, open } = createDialog('picture-popup', 'picture-title');
  const problem = h('p', { class: 'problem negative', role: 'alert' });
  const run = async (action, message) => { if (await change(action, message)) close(); };
  const input = h('input', { type: 'file', id: 'picture-file', accept: 'image/*', hidden: true, onchange: async () => {
    const [file] = input.files;
    if (!file) return;
    problem.textContent = '';
    try {
      const image = await shrink(file);
      await run(() => api.savePicture(list, id, image), t(address ? 'pictureChanged' : 'pictureAdded', { name }));
    } catch (error) {
      problem.textContent = errorText(error);
    }
    input.value = ''; // the same file can be chosen again
  } });
  dialog.append(h('div', {},
    h('div', { class: 'page-head' }, h('h2', { id: 'picture-title' }, t('pictureOf', { name })), button('close', close)),
    address && h('img', { src: address, alt: t('pictureOf', { name }) }),
    h('p', { class: 'muted' }, t('pictureHint')),
    input,
    h('div', { class: 'actions' },
      button(address ? 'changePicture' : 'choosePicture', () => input.click(), 'primary'),
      address && button('removePicture', () => run(() => api.removePicture(list, id), t('pictureRemoved', { name })), 'danger')),
    problem));
  open();
}

/** The picture or, without one, a drawing. It opens the popup, apart from the form with the information. */
export function pictureButton(list, item, drawing, context) {
  const address = pictureOf(list, item.id, context.state);
  const about = t(address ? 'editPictureOf' : 'addPictureOf', { name: item.name });
  return h('button', { type: 'button', class: `item-picture${address ? ' has-picture' : ''}`, 'aria-label': about, 'data-tip': about, onclick: () => openPicture(list, item, context) },
    address ? h('img', { src: address, alt: '' }) : drawing,
    h('span', { class: 'picture-mark' }, actionIcon('picture', 13)));
}
