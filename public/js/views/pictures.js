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

/** The popup of a picture. save(image) and remove() give a promise that is true when it was done, or explain the problem. */
function openPicture({ title, address, save, remove }) {
  const { dialog, close, open } = createDialog('picture-popup', 'picture-title');
  const problem = h('p', { class: 'problem negative', role: 'alert' });
  const input = h('input', { type: 'file', id: 'picture-file', accept: 'image/*', hidden: true, onchange: async () => {
    const [file] = input.files;
    if (!file) return;
    problem.textContent = '';
    try {
      if (await save(await shrink(file))) close();
    } catch (error) {
      problem.textContent = errorText(error);
    }
    input.value = ''; // the same file can be chosen again
  } });
  dialog.append(h('div', {},
    h('div', { class: 'page-head' }, h('h2', { id: 'picture-title' }, title), button('close', close)),
    address && h('img', { src: address, alt: title }),
    h('p', { class: 'muted' }, t('pictureHint')),
    input,
    h('div', { class: 'actions' },
      button(address ? 'changePicture' : 'choosePicture', () => input.click(), 'primary'),
      address && button('removePicture', async () => { if (await remove()) close(); }, 'danger')),
    problem));
  open();
}

/** The picture or, without one, a drawing. It opens the popup. */
const pictureCard = (about, drawing, popup) =>
  h('button', { type: 'button', class: `item-picture${popup.address ? ' has-picture' : ''}`, 'aria-label': about, 'data-tip': about, onclick: () => openPicture(popup) },
    popup.address ? h('img', { src: popup.address, alt: '' }) : drawing,
    h('span', { class: 'picture-mark' }, actionIcon('picture', 13)));

/** The picture of something saved. It changes at once, apart from the information. */
export function pictureButton(list, { id, name }, drawing, { state, change }) {
  const address = pictureOf(list, id, state);
  return pictureCard(t(address ? 'editPictureOf' : 'addPictureOf', { name }), drawing, {
    title: t('pictureOf', { name }), address,
    save: (image) => change(() => api.savePicture(list, id, image), t(address ? 'pictureChanged' : 'pictureAdded', { name })),
    remove: () => change(() => api.removePicture(list, id), t('pictureRemoved', { name })),
  });
}

/**
 * The picture inside a form, with the same button as in the page. The one of something new waits for the form to be saved,
 * and chosen() gives it. draw() gives the drawing, and refresh() draws it again.
 */
export function pictureField(list, item, draw, context) {
  let image = null;
  const place = h('div', { class: 'form-picture' });
  const refresh = () => place.replaceChildren(item
    ? pictureButton(list, item, draw(), { state: context.state, change: async (action, message) => shown(await context.change(action, message)) })
    : pictureCard(t(image ? 'changePicture' : 'addPicture'), draw(), {
      title: t('picture'), address: image,
      save: async (chosen) => { image = chosen; return shown(true); },
      remove: async () => { image = null; return shown(true); },
    }));
  function shown(changed) {
    if (changed) refresh();
    return changed;
  }
  refresh();
  return { place, refresh, chosen: () => image ?? undefined };
}
