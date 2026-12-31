// Third-party work used in the game. CC BY needs the author, the work, a link, the licence and what was changed
// wherever it's shared: shown on the Credits screen (main menu → Credits) and listed in the README (and the
// CREDITS.txt next to each model).
import { esc } from './UI.js';

export const CREDITS = [
  {
    what: 'Ball', title: 'Cricket Ball (Sports).', author: 'Rohit Pawar', authorUrl: 'https://sketchfab.com/rohit8999',
    url: 'https://sketchfab.com/3d-models/cricket-ball-sports-b13a0d69d6ca48d4b125de2cc2e7f940', license: 'CC BY 4.0', licenseUrl: 'http://creativecommons.org/licenses/by/4.0/',
    changes: 'Simplified for the game: stitching reduced, textures resized, one shape shared by both balls.',
  },
  {
    what: 'Ball', title: 'Cricket Ball (Sports) (White).', author: 'Rohit Pawar', authorUrl: 'https://sketchfab.com/rohit8999',
    url: 'https://sketchfab.com/3d-models/cricket-ball-sports-white-f7fb5ae0d11e4d37a2d9ebccfcba5592', license: 'CC BY 4.0', licenseUrl: 'http://creativecommons.org/licenses/by/4.0/',
    changes: 'Simplified for the game: stitching reduced, textures resized, one shape shared by both balls.',
  },
  {
    what: 'Keeper', title: 'Stylized Cricketer', author: 'kanesk06', authorUrl: 'https://sketchfab.com/kanesk06',
    url: 'https://sketchfab.com/3d-models/stylized-cricketer-8bb84d0f58dd4dac9d85d3a2e02c176b', license: 'CC BY 4.0', licenseUrl: 'http://creativecommons.org/licenses/by/4.0/',
    changes: 'Simplified, rigged with a skeleton and skin weights, kit recoloured per team.',
  },
  {
    what: 'Bat', title: 'Cricket BAT 3D model SS', author: 'knitro_vedant', authorUrl: 'https://sketchfab.com/knitro_vedant',
    url: 'https://sketchfab.com/3d-models/cricket-bat-3d-model-ss-757ec245077b4957820ad84ee746ecd6', license: 'CC BY 4.0', licenseUrl: 'http://creativecommons.org/licenses/by/4.0/',
    changes: "Scaled to the game's bat and turned so its face is forward.",
  },
  {
    what: 'Pads', title: 'cricket leg ped', author: 'arogeek', authorUrl: 'https://sketchfab.com/arogeek',
    url: 'https://sketchfab.com/3d-models/cricket-leg-ped-42f912de462d4522828ae04ca2363757', license: 'CC BY 4.0', licenseUrl: 'http://creativecommons.org/licenses/by/4.0/',
    changes: 'One pad of the pair, simplified, stood up and centred on the leg (mirrored for the other leg).',
  },
  {
    what: 'Helmet', title: 'Cricket Helmet_V1', author: 'pradeepaanandhi5420', authorUrl: 'https://sketchfab.com/pradeepaanandhi5420',
    url: 'https://sketchfab.com/3d-models/cricket-helmet-v1-9b608ca09b8d46fd8579986d22c7ecb7', license: 'CC BY 4.0', licenseUrl: 'http://creativecommons.org/licenses/by/4.0/',
    changes: 'Turned to face forward, logos left out, simplified, the shell coloured per team.',
  },
  {
    what: 'Stadium', title: 'Cricket stadium', author: 'Hassnain_ALy', authorUrl: 'https://sketchfab.com/Hassnain_ALy',
    url: 'https://sketchfab.com/3d-models/cricket-stadium-b4b9964dacc9444e8a265a81fca22afb', license: 'CC BY 4.0', licenseUrl: 'http://creativecommons.org/licenses/by/4.0/',
    changes: 'Scaled and turned, boundary boards lowered, its pitch, ground and seat blocks left out, scoreboard showing the match.',
  },
  {
    what: 'Players', title: 'indian male character', author: 'Aashutosh Dabhade', authorUrl: 'https://sketchfab.com/adabhade17',
    url: 'https://sketchfab.com/3d-models/indian-male-character-0baf0a4bbe314764a8d7b639e8f600ca', license: 'CC BY 4.0', licenseUrl: 'http://creativecommons.org/licenses/by/4.0/',
    changes: "The shirt's lettering and number painted out, kit recoloured per team.",
  },
];

const a = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;

/** The Credits screen's list: each model, what it is in the game, its author, licence and what was changed. */
export function creditsListHTML() {
  return `<ul class="credits-list">${CREDITS.map(c => `<li>
    <span class="cr-what">${esc(c.what)}</span>
    <div class="cr-body">
      <div class="cr-title">${a(c.url, c.title.replace(/\.$/, ''))}</div>
      <div class="cr-by">by ${a(c.authorUrl, c.author)} · ${a(c.licenseUrl, c.license)}</div>
      ${c.changes ? `<div class="cr-note">${esc(c.changes)}</div>` : ''}
    </div></li>`).join('')}</ul>`;
}
