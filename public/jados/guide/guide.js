/* JADOS Round 3. Local examples from the approved drawings, motion and interaction scripts. No account access. */
(() => {
  const page = document.body.dataset.page;

  const handles = ["c", "b", "a"];
  const two = (n) => String(n).padStart(2, "0");
  const reduce = matchMedia("(prefers-reduced-motion:reduce)");
  function fit() {
    document.documentElement.style.setProperty("--fit", Math.min(1, innerWidth / 390));
  }
  fit();
  addEventListener("resize", fit);
  let serial = 0;
  const seq = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join("");
  const vector = (view, body, cls = "") => `<svg class="${cls}" preserveAspectRatio="${["sky", "curve", "portrait", "foodArt"].includes(cls) ? "xMidYMid slice" : "xMidYMid meet"}" viewBox="${view}" aria-hidden="true" fill="none" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
  const glyphs = {
    today: "M3 10 12 3 21 10V21H15V14H9V21H3Z",
    body: "M2 12H7L10 4 14 20 17 12H22",
    foods: "M3 3V8Q3 12 7 12T11 8V3M7 3V21M20 3Q15 4 15 14H20M20 3V21",
    settings: "M3 7H6M12 7H21M3 17H12M18 17H21M12 7a3 3 0 1 1-6 0a3 3 0 1 1 6 0M18 17a3 3 0 1 1-6 0a3 3 0 1 1 6 0",
    coach: "M20 14Q22 12 22 9Q22 3 12 3T2 11Q2 15 6 17L5 21L12 18Q17 18 20 14ZM8 10H8.1M12 10H12.1M16 10H16.1",
    plus: "M5 12H19M12 5V19",
    check: "M4 12 10 18 21 6",
    up: "M12 20V4M5 11 12 4 19 11",
    next: "M9 5 16 12 9 19",
    back: "M15 5 8 12 15 19",
    arrow: "M4 12H20M13 5 20 12 13 19",
    launch: "M5 19 19 5M5 5H19V19",
    water: "M12 2C10 6 5 10 5 14A7 7 0 0 0 19 14C19 10 14 6 12 2ZM9 14Q9 17 12 17",
    week: "M3 6H21V21H3ZM7 3V8M17 3V8M3 11H21M7 16H10M14 16H17",
    scan: "M3 8V4H8M16 4H21V8M3 16V20H8M16 20H21V16M7 8V16M10 8V16M14 8V16M17 8V16",
    mic: "M9 6A3 3 0 0 1 15 6V12A3 3 0 0 1 9 12ZM5 11A7 7 0 0 0 19 11M12 18V22",
    history: "M3 10A9 9 0 1 1 5 18M3 4V10H9M12 7V12L16 14",
    play: "M6 4 19 12 6 20Z",
    repeat: "M4 10A8.5 8.5 0 1 1 5 17M4 4V10H10",
    fire: "M12 2Q13 8 7 11L6 7Q-1 20 12 22Q26 20 17 6L16 11Z"
  };
  function icon(name, size = 22) {
    return `<svg aria-hidden="true" class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="var(--stroke,1.9)" stroke-linecap="round" stroke-linejoin="round"><path d="${glyphs[name]}"/></svg>`;
  }
  Object.assign(glyphs, {
    heart: "M12 21 3.7 13C-3 4 8 0 12 7 16 0 27 4 20.3 13Z",
    bell: "M4 17H20Q18 15 18 10A6 6 0 0 0 6 10Q6 15 4 17M10 20Q12 23 14 20M12 3V2",
    send: "M2 9 22 2 15 22 11 13 2 9M11 13 22 2",
    x: "M6 6 18 18M18 6 6 18",
    down: "M5 9 12 16 19 9",
    search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
    save: "M5 3H19V21L12 16 5 21Z",
    pause: "M8 5V19M16 5V19",
    person: "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21Q4 14 12 14T20 21Z",
    group: "M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21Q2 15 9 15T16 21M16 5Q22 8 16 12M18 15Q22 16 22 21",
    cook: "M6 16V12Q0 10 3 5Q5 3 8 4Q12-1 16 4Q22 3 22 8Q22 11 18 12V16ZM6 19H18V21H6Z",
    timer: "M21 13A9 9 0 1 1 3 13 9 9 0 1 1 21 13M10 1H14M12 13 16 9",
    moon: "M20 16A9 9 0 0 1 8 4 9 9 0 1 0 20 16Z",
    walk: "M14 4a1.5 1.5 0 1 1 .1 0M6 12 9 8 13 8 17 12 20 12M12 8 10 15 15 17 16 22M10 15 6 21",
    weight: "M3 9V15M6 6V18M6 12H18M18 6V18M21 9V15",
    dots: "M5 12h.2M12 12h.2M19 12h.2",
    wave: "M3 11v3M7 7v10M12 2v20M17 8v8M21 11v3",
    tiles: "M3 3H10V12H3ZM14 3H21V8H14ZM3 16H10V21H3ZM14 12H21V21H14Z",
    call: "M6 3H3Q1 18 18 21L22 16 16 13 13 15Q9 13 8 10L10 7Z",
    star: "M12 1Q12 12 23 12Q12 12 12 23Q12 12 1 12Q12 12 12 1Z",
    mute: "M3 9H7L13 4V20L7 15H3ZM17 9l5 6M22 9l-5 6"
  });
  const brand = {
    a: { title: "Voltage", accent: "#F2FF16", warm: "#FF7641", soft: "#A1EEFF", paper: "#0E0F0C", headline: "Unbounded", body: "Space Grotesk", line: "Acid lettering, cut numerals and a quick flip give each personal best its own moment.", type: "Unbounded 900 for 12’s wide, low wordmark. Space Grotesk 500 for the wide figures and open counters in 13.", material: "An ink-black ground holds the yellow signal. Use blue for water and orange for time. Keep white for content.", motion: "Snap into place. At a streak, invert the surface and cut the number into three slices.", voice: ["Seven days running.", "Your circle has a new route.", "Save the bowl for later?"] },
    b: { title: "Alloy", accent: "#86EDFF", warm: "#FFABD5", soft: "#C3CAFF", paper: "#101216", headline: "Archivo Black", body: "Schibsted Grotesk", line: "A foil wordmark and a cold blue edge turn the daily log into a pocket instrument.", type: "Archivo Black carries the tight, heavy stamp from 18. Schibsted Grotesk 500 keeps the stat rows in 13 open.", material: "Use reflected silver for the day pass and hardware. Cyan marks selection. Pink belongs on printed labels.", motion: "Glide to the notch. A soft highlight moves across the pass as Coach switches state.", voice: ["Three laps recorded.", "One recipe from your circle.", "The timer has four minutes left."] },
    c: { title: "Wildtype", accent: "#FF6244", warm: "#FAC65D", soft: "#FFA9D9", paper: "#110E0D", headline: "Bricolage Grotesque", body: "Schibsted Grotesk", line: "A sprinting cat cuts through curved type, carrying Sweet and Salty from the feed to the share card.", type: "Bricolage Grotesque 800 gives 12’s dense lowercase form an angled stance. Schibsted Grotesk sets the compact lines from 15.", material: "Print the animal in black on vermilion. Use amber for Sweet and pink for social activity. Keep the feed dark.", motion: "The cat springs forward. The orb opens quickly, then settles slowly between replies.", voice: ["Salty is out early.", "Who’s cooking after the run?", "Send the recipe to your circle."] }
  };
  const uid = () => "j" + ++serial;
  function logo(d) {
    return `<span class="logo" aria-label="JADOS">${d === "b" ? "JADOS" : "jados"}</span>`;
  }
  const grain = (id, opacity = 0.16) => `<filter id="${id}noise" x="0" y="0" width="100%" height="100%"><feTurbulence baseFrequency=".7" numOctaves="3" seed="5" stitchTiles="stitch"/></filter><rect width="100%" height="100%" filter="url(#${id}noise)" opacity="${opacity}" style="mix-blend-mode:overlay"/>`;
  function skyArt(d) {
    const id = uid(), colors = { a: ["#FFE1A1", "#DA995B", "#537991", "#102F43"], b: ["#FFE4C2", "#A6BDC9", "#3D5D6A", "#091725"], c: ["#FFDA9E", "#FD7A40", "#7B444A", "#20314A"] }[d];
    return vector("0 0 450 440", `<defs><linearGradient id="${id}" x1=".4" x2=".72" y2="1">${colors.map((c, i) => `<stop offset="${[0, 0.26, 0.7, 1][i]}" stop-color="${c}"/>`).join("")}</linearGradient>
 <filter id="${id}cloud"><feTurbulence baseFrequency=".011 .015" numOctaves="6" seed="31"/><feColorMatrix values="0 0 0 0 1 0 0 0 0 .93 0 0 0 0 .78 3.4 0 0 0 -1.6"/></filter></defs>
 <rect width="450" height="440" fill="url(#${id})"/><rect width="450" height="440" filter="url(#${id}cloud)" opacity=".58"/>
 ${grain(id, 0.32)}`, "sky");
  }
  function jumper(d) {
    const id = uid(), accent = brand[d].accent;
    return vector("0 0 450 440", `<defs>
 <linearGradient id="${id}skin" x2=".7" y2=".8"><stop stop-color="#FFC08A"/><stop offset=".2" stop-color="#ad5832"/><stop offset=".65" stop-color="#52281e"/><stop offset="1" stop-color="#25191b"/></linearGradient>
 <linearGradient id="${id}silk" x1=".1" x2=".6" y2="1"><stop stop-color="#fffae9"/><stop offset=".36" stop-color="#eeeade"/><stop offset=".72" stop-color="#939896"/><stop offset="1" stop-color="#252D30"/></linearGradient>
 <linearGradient id="${id}shoe" x2="1" y2=".7"><stop stop-color="#46464A"/><stop offset=".5" stop-color="#10161b"/><stop offset="1" stop-color="#020610"/></linearGradient>
 </defs>
 <g transform="rotate(9 220 220)">
 <g fill="#141319">${seq(26, (i) => `<circle cx="${190 + 18 * Math.sin(i * 5.1)}" cy="${76 + 15 * Math.cos(i * 5.1)}" r="${5 + i % 5}"/>`)}
 <path fill="url(#${id}skin)" d="M180 98Q192 91 194 82L211 89 215 111 197 128 176 111ZM189 72Q203 57 213 73L220 86 216 88Q218 108 192 96Q179 87 189 72"/>
 <path d="M180 75Q190 59 212 66L211 72 180 83" fill="${accent}"/>
 <path d="M204 78 213 79M208 92 214 91" stroke="#170f10" stroke-width="2.4"/>
 <path class="reach" d="M210 119Q237 114 259 85L284 45 292 35 295 20 301 15 299 30 313 16 318 18 305 34 323 25 325 30 308 43 293 54Q288 88 266 115L224 153Z" fill="url(#${id}skin)"/>
 <path class="swing" d="M193 111Q171 95 153 113L107 170 50 146 37 131 25 127 14 136 30 142 14 143 15 150 28 155 9 159 12 164 50 166Q94 209 119 198L171 154Z" fill="url(#${id}skin)"/>
 <path fill="url(#${id}silk)" d="M190 97Q206 116 218 101L243 106 264 134 244 146 269 184 255 211 178 229 165 181 159 143 135 142 146 113 172 98Z"/>
 <path d="M157 135 202 147 175 145 193 183 175 163 184 201 224 170 205 193 255 175 210 208 175 212Z" fill="#20222b" opacity=".39"/>
 <path fill="${accent}" d="M170 115 185 113 191 124 176 127ZM218 160 244 139 249 149 225 168Z"/>
 <path fill="url(#${id}skin)" d="M251 211Q299 177 341 196Q368 211 346 234L291 286 262 261 300 223 270 244Z"/><path class="knee" fill="url(#${id}skin)" d="M198 244 244 264 176 359 135 338Z"/>
 <path fill="#10151C" d="M176 194Q217 202 257 174L278 182 312 173 330 235 286 251 271 241 251 288 163 258 181 228Z"/>
 <path fill="#373942" d="M176 202 224 201 265 183 227 214 291 193 261 221 223 216 200 249 209 216Z"/>
 <path d="M184 245 251 270M311 180 322 223" stroke="${accent}" stroke-width="5"/>
 <g class="knee"><path fill="url(#${id}silk)" d="M157 300 197 324 165 368 119 347Z"/>
 <path d="M150 308 188 330M145 315 183 337" stroke="#12141a" stroke-width="4"/></g>
 <path fill="#ddd9c9" d="M266 255 288 279 361 238 382 249 374 266 282 300 251 277Z"/>
 <path fill="#0b1115" d="M267 275Q310 280 346 249Q396 225 389 260Q376 284 298 301Q266 304 255 281Z"/>
 <path d="M285 291 370 262M350 252 369 267" stroke="#53504b" stroke-width="4"/>
 <g class="knee"><g transform="rotate(-32 120 370)">
 <path fill="#f4edda" d="M72 316Q98 295 131 315L165 364 166 403Q136 433 84 405L59 366Z"/>
 <path d="M85 311Q124 298 141 338L160 397Q134 433 93 401L66 358Q61 336 85 311Z" fill="url(#${id}shoe)"/>
 <path d="M92 322Q120 319 126 348L93 367 82 346Z" fill="#22292e"/>
 ${seq(6, (i) => `<path d="M${74 + i * 3} ${339 + i * 9}l57 -15" stroke="#515557" stroke-width="3"/>`)}
 <path d="M103 387 150 377 145 397 114 402Z" fill="${accent}"/>
 </g></g></g>`, "jumper");
  }
  function scene(d) {
    return `<div class="scene">${skyArt(d)}${jumper(d)}</div>`;
  }
  function portrait(i = 0) {
    const id = uid(), skin = ["#9c5635", "#e79161", "#472b22", "#bb7048", "#dba079", "#78472d"][i % 6], light = ["#f7e4b3", "#ffd398", "#ffc099", "#ffad7c", "#ffd985", "#d99566"][i % 6], bg = ["#A1C4D1", "#DF6840", "#E9DFD0", "#b2b3aa", "#6596BF", "#ffd763"][i % 6];
    return vector("0 0 96 96", `<defs><linearGradient id="${id}"><stop stop-color="${light}"/><stop offset=".38" stop-color="${skin}"/><stop offset="1" stop-color="#301b1a"/></linearGradient></defs>
 <rect width="96" height="96" fill="${bg}"/>
 <g transform="${i % 2 ? "translate(94 0) scale(-1 1)" : ""} rotate(${i % 3 * 6 - 4} 48 48)">
 <path fill="url(#${id})" d="M31 61 26 43 30 18 56 13 69 23 71 36 78 48 73 50Q75 70 57 67L56 74 78 82 85 104 4 104 14 81 32 75Z"/>
 <g fill="#121214"><path d="M30 65Q9 50 19 27Q18 8 43 7Q68 2 74 20L55 22 44 43 38 43Z"/>
 ${seq(15, (j) => `<circle cx="${40 + (17 + i % 3 * 3) * Math.cos(j * 88)}" cy="${25 + 14 * Math.sin(j * 88)}" r="${i % 2 === 0 ? 4 : 8}"/>`)}
 <path d="M9 87 34 69Q41 80 57 71L86 86 96 103H-5Z" fill="${i % 3 === 1 ? "#fffde2" : "#181719"}"/></g>
 <path d="M51 35 68 33M57 39 65 38M60 55 71 54" stroke="#21110d" stroke-width="2.4"/>
 ${i % 3 === 0 ? '<path fill="#161619" d="M29 33 75 29 69 44 55 45 47 36 29 37Z"/><path stroke="#e2ede1" d="M48 34 72 32"/>' : i % 3 === 1 ? '<circle cx="38" cy="53" r="7" stroke="#fed38c" stroke-width="2"/>' : '<path fill="#f94" d="M20 24 32 9 68 14 87 29 38 24Z"/>'}
 </g>${grain(id, 0.25)}`, "portrait");
  }
  function avatar(i) {
    return `<span class="avatar">${portrait(i)}</span>`;
  }
  function dish() {
    const id = uid();
    return vector("0 0 390 420", `<defs>
 <radialGradient id="${id}bg"><stop stop-color="#878542"/><stop offset=".65" stop-color="#5c521b"/><stop offset="1" stop-color="#10190e"/></radialGradient>
 <linearGradient id="${id}fish" x1=".1" x2=".6" y2="1"><stop stop-color="#ffa456"/><stop offset=".43" stop-color="#e94b18"/><stop offset=".82" stop-color="#a9200b"/><stop offset="1" stop-color="#561607"/></linearGradient>
 <radialGradient id="${id}lime"><stop stop-color="#fcffbc"/><stop offset=".8" stop-color="#c6d631"/><stop offset=".95" stop-color="#e6ed92"/><stop offset="1" stop-color="#617212"/></radialGradient>
 </defs>
 <rect width="390" height="420" fill="#362921"/>
 <circle cx="195" cy="217" r="230" fill="url(#${id}bg)" stroke="#c2ae88" stroke-width="10"/>
 ${seq(120, (i) => `<ellipse cx="${195 + 196 * Math.sqrt(i / 120) * Math.cos(i * 52)}" cy="${217 + 190 * Math.sqrt(i / 120) * Math.sin(i * 52)}" rx="12" ry="4" fill="${["#c49246", "#fcda93", "#fff0bd", "#b07d43"][i % 4]}" transform="rotate(${71 * i} 195 217)"/>`)}
 ${seq(15, (i) => `<path d="M60 203Q25 76 94 21Q165 113 60 203Z" transform="rotate(${i * 37} 195 217)" fill="${["#152f0b", "#527727", "#84a43a", "#305015"][i % 4]}"/>`)}
 <g transform="rotate(-34 206 237)">
 <path fill="url(#${id}fish)" stroke="#691c08" stroke-width="9" d="M29 186Q18 126 82 122L317 121Q347 121 345 170L316 299Q300 346 253 337L70 308Q31 296 29 186Z"/>
 ${seq(10, (i) => `<path d="M${44 + i * 30} 136q-31 45 4 79t-3 79" fill="none" stroke="${i % 3 === 1 ? "#ffb367" : "#ffa35e"}" stroke-width="7" opacity=".74"/>`)}
 ${seq(98, (i) => `<ellipse cx="${54 + i * 137 % 253}" cy="${142 + i * 87 % 158}" rx="${i % 5 + 2}" ry="${1 + i % 3}" fill="${["#561e09", "#ffd499", "#862607", "#280f07", "#f47013"][i % 5]}"/>`)}</g>
 <g transform="translate(312 97)"><circle r="85" fill="url(#${id}lime)"/>${seq(10, (i) => `<path d="M0 0 72 0" transform="rotate(${36 * i})" stroke="#fff5cc" stroke-width="4"/>`)}<circle r="13" fill="#fff8d5"/></g>
 ${seq(27, (i) => `<g transform="translate(${35 + i * 103 % 284} ${140 + i * 61 % 185}) rotate(${i * 17})"><ellipse rx="14" ry="8" fill="none" stroke="${i % 4 === 0 ? "#fc420f" : "#71a524"}" stroke-width="4"/><ellipse rx="11" ry="6" stroke="#dbd759" stroke-width="2"/></g>`)}
 ${grain(id, 0.54)}`, "foodArt");
  }
  function mascot() {
    return vector("0 0 320 112", `<g fill="#090909">
 <path d="M12 75Q0 39 45 57T96 51" fill="none" stroke="#090909" stroke-width="7" stroke-linecap="round" class="tail"/>
 <g class="hind"><path d="M118 44Q98 31 83 56L65 74 19 91 8 100 39 99 93 85 130 63Z"/><path d="M120 48 137 68 114 99 137 103 154 68 145 53Z"/></g>
 <path d="M80 58Q86 25 125 33Q156 44 191 33Q221 20 245 29L252 20 263 31 282 37 279 50 263 48 256 59 219 61Q199 74 172 61L135 55Q98 78 80 58Z"/>
 <g class="fore"><path d="M207 50Q231 56 248 67L287 62 309 70 302 75 283 73 240 84 199 67ZM217 45 211 70 186 99 171 100 193 70 194 47Z"/></g>
 <g fill="var(--cat)"><path d="M100 45 121 39 103 58 88 58ZM142 42 156 47 135 49ZM173 50 202 38 189 49ZM212 39 220 47 198 59ZM261 37 269 39 262 41Z"/></g></g>`, "cat");
  }
  function tribe() {
    const id = uid();
    const lines = seq(26, (i) => {
      const r = 38 + 16 * i;
      return `<path id="${id}p${i}" d="M${12 - r} 262a${r} ${r} 0 1 1 ${r * 2} 0a${r} ${r} 0 1 1 -${r * 2} 0"/>
 <text fill="currentColor" font-size="15.5" font-family="Georgia,serif"><textPath href="#${id}p${i}" startOffset="${i % 3}%">${"Just a dash of salt. Just a dash of sugar. The city runs together. ".repeat(6)}</textPath></text>`;
    });
    return `<div class="tribe">${vector("0 0 420 320", lines, "curve")}${mascot()}</div>`;
  }
  function orb() {
    const id = uid();
    return `<div class="orb">${vector("0 0 210 210", `<defs>
 <radialGradient id="${id}bg"><stop stop-color="#fff8d8"/><stop offset=".16" stop-color="#ff862a" stop-opacity=".95"/><stop offset=".61" stop-color="#f44607" stop-opacity=".12"/><stop offset=".92" stop-color="#ff7647" stop-opacity=".08"/><stop offset="1" stop-color="#ffad66" stop-opacity=".44"/></radialGradient>
 <linearGradient id="${id}petal" x1=".35" x2=".75" y2="1"><stop stop-color="#fff"/><stop offset=".6" stop-color="#ffcf8a" stop-opacity=".77"/><stop offset="1" stop-color="#ff7832" stop-opacity=".06"/></linearGradient>
 <linearGradient id="${id}fire" x2="1" y2="1"><stop stop-color="#ff8a0d"/><stop offset="1" stop-color="#f54003" stop-opacity=".23"/></linearGradient>
 </defs><circle cx="105" cy="105" r="94" fill="url(#${id}bg)" stroke="#ff9054" stroke-width="1.5"/>
 <g class="petals">${seq(20, (i) => `<g transform="rotate(${i * 18} 105 105)"><path class="petal" style="--delay:-${i * 0.21}s" opacity="${i % 3 === 0 ? 0.92 : 0.68}" fill="url(#${id}${i > 3 && i < 16 ? "fire" : "petal"})" d="M105 106Q${49 + i % 6 * 10} 59 99 ${14 + i % 4 * 12}Q125 15 105 106Z"/></g>`)}</g>
 <ellipse cx="105" cy="105" rx="86" ry="97" stroke="#FFB17A" opacity=".44" class="halo"/><ellipse cx="105" cy="105" rx="96" ry="90" stroke="#FF762A" opacity=".4" class="halo back"/>
 </svg>`.replace("</svg>", ""), "core")}</div>`;
  }
  const btn = (act, body, label = act, cls = "") => `<button type="button" class="${cls}" data-act="${act}" aria-label="${label}">${body}</button>`;
  const row = (a, b, cls = "") => `<div class="row ${cls}">${a.startsWith("<") ? a : "<span>" + a + "</span>"}${b.startsWith("<") ? b : "<span>" + b + "</span>"}</div>`;
  function statusBar(faceOn = false, locked = false) {
    return `<div class="status" aria-hidden="true"><b>${locked ? "5:42" : "9:41"}</b><div class="island">${faceOn ? face() + wave(9) : ""}</div>${vector("0 0 72 16", '<path fill="currentColor" d="M0 15V10H3V15ZM5 15V7H8V15ZM10 15V4H13V15ZM15 15V1H18V15ZM22 5Q32-4 42 5L40 7Q32 0 24 7ZM26 9Q32 3 38 9L36 11Q32 7 28 11ZM29 12Q32 9 35 12L32 15Z"/><rect x="47" y="2" width="22" height="12" rx="3" stroke="currentColor"/><rect x="49" y="4" width="16" height="8" rx="2" fill="currentColor"/><path d="M71 6v4" stroke="currentColor" stroke-width="2"/>')}</div>`;
  }
  function score() {
    const stats = [["moon", "Sleep", "7h 42m", "#ff7c29"], ["weight", "Training", "42 min", "#b9d347"], ["walk", "Steps", "8,642", "#af93ff"], ["foods", "Protein", "98 g", "#80dbf6"]];
    return `<div class="score"><div class="scoreSide"><small>Daily score</small>${btn("streak", "83", "Play streak animation", "scoreNo")}<div class="gridDots" aria-label="Three goals met">${seq(88, (i) => `<i class="${i >= 77 && i < 80 ? "lit" : ""}"></i>`)}</div></div>
 <div class="stats">${stats.map(([ic, label, n, color]) => `<div style="--tone:${color}"><span>${icon(ic, 16)}</span><small>${label}</small><b>${n}</b></div>`).join("")}</div></div>`;
  }
  const periods = [
    [27, 48, 25, "1,440", "98 g", "172 g", "40 g", "5 cups"],
    [25, 47, 28, "2,100", "132 g", "245 g", "66 g", "7 cups"],
    [28, 46, 26, "2,080", "146 g", "239 g", "60 g", "6 cups"]
  ];
  function macroChart(index = 0) {
    const values = periods[index], colors = ["#3977ff", "#ffae0e", "#7449e9"];
    let at = 0;
    const lines = colors.map((c, i) => {
      const pct = values[i], start = at;
      at += pct;
      const angle = ((start + pct / 2) * 3.6 - 90) * Math.PI / 180;
      return `<circle cx="105" cy="105" r="82" stroke="${c}" stroke-width="17" stroke-linecap="round" pathLength="100" transform="rotate(${-90 + start * 3.6 + 7.2} 105 105)" stroke-dasharray="${pct - 4} 100"/>
 <g transform="translate(${105 + 92 * Math.cos(angle)},${105 + 92 * Math.sin(angle)})"><rect x="-22" y="-12" width="44" height="24" rx="11" fill="white"/><text x="0" y="5" fill="#131316" text-anchor="middle" font-size="16" font-weight="700">${pct}%</text></g>`;
    }).join("");
    return `<div class="macroRing">${vector("0 0 210 210", lines)}<small>${index ? "Avg kcal" : "Kcal logged"}</small><b>${values[3]}</b></div>`;
  }
  function nutrition(index = 0) {
    return `<div class="nutrition light"><div class="macros">${macroChart(index)}
 <div class="tiles">${["Protein", "Carbs", "Fat", "Water"].map((t, i) => `<div><small>${t}</small><b>${periods[index][4 + i]}</b></div>`).join("")}</div></div>
 <div class="range">${["Day", "Week", "Month"].map((t, i) => btn("range", t, t, i === index ? "selected" : "")).join("")}</div></div>`;
  }
  function face() {
    return dashFace("idle");
  }
  function wave(n = 24) {
    return `<span class="wave">${seq(n, (i) => `<i style="height:${18 + 74 * Math.abs(Math.sin(i * 1.75) * Math.sin(i * 0.32))}%;--delay:-${i * 0.21}s"></i>`)}</span>`;
  }
  const caps = [
    "M2 34H20Q20 44 29 44Q38 44 38 34V17H17V2H57V34Q57 60 29 60Q2 60 2 34Z",
    "M0 59 19 2H44L64 59H44L41 49H22L19 59ZM26 35H37L31 15Z",
    "M3 2H32Q62 2 62 30Q62 59 32 59H3ZM22 18V43H31Q42 43 42 30Q42 18 31 18Z",
    "M32 1C53 1 63 11 63 30S53 60 32 60Q1 60 1 30Q1 1 32 1ZM32 17Q21 17 21 30Q21 44 32 44Q43 44 43 30Q43 17 32 17Z",
    "M60 20H40Q39 14 30 14Q22 14 22 18C22 24 62 18 62 40Q62 60 31 60Q1 60 1 39H21Q22 46 32 46Q41 46 41 42C41 35 2 42 2 20Q2 1 31 1Q60 1 60 20Z"
  ];
  const lower = [
    "M11 0H32V13H11ZM11 16H32V54Q32 75 0 71V57Q11 58 11 51Z",
    "M38 16H57V59H38V54Q32 61 21 60Q0 60 0 37Q0 15 21 15Q32 15 38 21ZM29 29Q20 29 20 37Q20 46 29 46Q38 46 38 37Q38 29 29 29Z",
    "M38 0H57V59H38V54Q32 61 21 60Q0 60 0 37Q0 15 21 15Q32 15 38 21ZM29 29Q20 29 20 37Q20 46 29 46Q38 46 38 37Q38 29 29 29Z",
    "M29 15Q58 15 58 37Q58 60 29 60Q0 60 0 37Q0 15 29 15ZM29 29Q20 29 20 37Q20 46 29 46Q38 46 38 37Q38 29 29 29Z",
    "M54 30H35Q34 25 27 25Q21 25 21 28C21 32 55 28 55 44Q55 60 28 60Q1 60 0 44H19Q20 49 28 49Q35 49 35 46C35 41 1 46 1 30Q1 15 28 15Q54 15 54 30Z"
  ];
  const marks = [
    ["Breakaway", "Three cuts accelerate into a forward J.", "M6 7H55L46 22H0ZM37 26H58L41 55H6L14 40H28ZM60 7H76L66 22H50Z"],
    ["Split lap", "Two hooked lanes share a finish line.", "M17 2H78L54 44Q46 58 29 58H0L8 44H30Q38 44 42 37L54 16H9ZM15 21H45L37 35H7Z"],
    ["Spark", "A burst inside a cut race bib.", "M21 0H75L55 60H0ZM42 7L41 26L63 29L39 33L27 54L29 34L10 31L32 27Z"],
    ["Press", "A single folded sheet forms an open J.", "M7 1H72V35Q72 59 46 59H30Q4 59 4 33H26Q26 41 37 41Q50 41 50 34V18H7Z"],
    ["Plate", "A weight plate with grip slots and a centre bore.", "M8 30a30 30 0 1 1 60 0a30 30 0 1 1 -60 0ZM14.5 30a23.5 23.5 0 1 1 47 0a23.5 23.5 0 1 1 -47 0ZM17.5 30a20.5 20.5 0 1 1 41 0a20.5 20.5 0 1 1 -41 0ZM32 30a6 6 0 1 1 12 0a6 6 0 1 1 -12 0ZM23.0 23.0A16.5 16.5 0 0 1 53.0 23.0A2.75 2.75 0 0 1 48.0 25.4A11 11 0 0 0 28.0 25.4A2.75 2.75 0 0 1 23.0 23.0ZM53.0 37.0A16.5 16.5 0 0 1 23.0 37.0A2.75 2.75 0 0 1 28.0 34.6A11 11 0 0 0 48.0 34.6A2.75 2.75 0 0 1 53.0 37.0Z"],
    ["Ingot", "A hallmark stamp: a bevelled ingot with a polish glint.", "M14 4H62L76 56H0ZM17.5 9H58.5L69.5 51H6.5ZM20 12H56L66 48H10ZM38 17Q39.6 28.4 51 30Q39.6 31.6 38 43Q36.4 31.6 25 30Q36.4 28.4 38 17Z"],
    ["Pounce", "A cat’s head, ears pinned, eyes on the next meal.", "M6 0L24 14Q40 9 56 14L74 0L72 26Q78 38 66 48L44 60H36L14 48Q2 38 8 26ZM11 7L21 16L13 22ZM69 7L67 22L59 16ZM17 31L33 33L31 39Q22 39 17 31ZM63 31Q58 39 49 39L47 33ZM35 45H45L40 50Z"],
    ["Track", "A paw print with a sharp ink edge.", "M8 36Q28 12 49 27L65 46Q62 59 45 56Q27 53 12 58Q-3 53 8 36ZM10 2Q28 0 16 23Q-1 23 10 2ZM32 0Q50 -4 38 19Q22 21 32 0ZM54 3Q72 -1 59 22Q44 25 54 3ZM69 18Q86 15 73 37Q58 41 69 18Z"],
    ["Claw", "Three ink strokes curve into a J tail.", "M4 47Q10 19 34 2L17 34Q36 13 58 0L35 33Q53 16 78 8L53 36Q27 65 9 59Q-1 56 4 47Z"]
  ];
  function markArt(i, solo = false) {
    const d = "abc"[Math.floor(i / 3)], id = uid(), low = [0, 2, 6, 8].includes(i), size = low ? 264 : 319;
    const foil = `<linearGradient id="${id}f" x1=".1" y1="0" x2=".4" y2="1"><stop stop-color="#d5eaf5"/><stop offset=".34" stop-color="#ffffff"/><stop offset=".53" stop-color="#9fb2bc"/><stop offset=".78" stop-color="#f2faff"/><stop offset="1" stop-color="#c4ced6"/></linearGradient>`;
    const emblem = `<path fill-rule="evenodd" d="${marks[i][2]}"/>`;
    const letters = (low ? lower : caps).map((p, k) => `<g transform="translate(${low ? [0, 34, 93, 152, 211][k] : k * 64},0)"><path class="letter" d="${p}" fill-rule="evenodd"/></g>`).join("");
    const slant = [-10, -16, 0, 0, 0, 0, -17, -13, -20][i];
    const tr = `translate(${104 + Math.abs(slant) * 0.53} ${low ? -3 : 1}) skewX(${slant}) scale(${302 / size} ${[1, 0.95, 1, 0.98, 1.04, 1, 1.02, 1.06, 0.96][i]})`;
    const cut = `<mask id="${id}m" maskUnits="userSpaceOnUse" x="-80" y="-60" width="550" height="200"><rect x="-80" y="-60" width="550" height="200" fill="white"/><path stroke="black" stroke-width="${i === 8 ? 3 : 2}" d="${["M-5 49L273 30", "M-5 35H340", "M118 0L96 75", "M160 0L160 62", "M-3 30H340", "M117 0L95 74", "M-4 70L256 21", "M-2 50L340 24", "M-4 65L270 18M-4 75L270 28"][i]}"/></mask>`;
    return `<svg class="wordArt" role="img" aria-label="JADOS · ${marks[i][0]}" viewBox="${solo ? "-7 -7 94 75" : "-5 -12 426 90"}"><defs>${foil}${cut}</defs><g fill="${d === "b" && i !== 4 ? "url(#" + id + "f)" : "currentColor"}"><g class="sign">${emblem}</g>${solo ? "" : `<g transform="${tr}"><g mask="url(#${id}m)">${letters}</g></g>`}</g></svg>`;
  }
  function markTile(m, i) {
    const d = "abc"[Math.floor(i / 3)];
    return `<article class="markTile ${d}" id="logo${i}"><small>${brand[d].title} / ${two(i % 3 + 1)}</small><h3>${m[0]}</h3><button class="markStage v${i}" data-logo="tap" aria-label="Animate ${m[0]}">${markArt(i)}</button><p>${m[1]}</p><div class="markTools"><button data-logo="launch">${icon("play", 15)} Launch</button><button data-logo="tap">${icon("repeat", 15)} React</button></div>${meter()}</article>`;
  }
  function logoPage() {
    const order = [6, 7, 8, 3, 4, 5, 0, 1, 2];
    return `${intro("Identity in motion", "Nine hand-drawn lockups, led by Wildtype and Alloy. Play a launch or tap the artwork to see how the mark reacts.")}<div class="columns markGrid">${order.map((i) => markTile(marks[i], i)).join("")}</div>`;
  }
  function runMark(tile, kind = "launch", at = null) {
    const i = +tile.id.slice(4), art = tile.querySelector(".wordArt"), launch2 = kind === "launch";
    art.getAnimations({ subtree: true }).forEach((a) => a.cancel());
    if (reduce.matches) {
      measure(tile, 0);
      return;
    }
    const total = launch2 ? [920, 1060, 840][Math.floor(i / 3)] : 600;
    const starts = ["translate(-40px,14px) skewX(-38deg)", "translateX(68px) scaleX(.1)", "rotate(-135deg) scale(.15)", "translateY(-70px)", "translate(33px,-45px) rotate(90deg)", "rotate(-165deg) scale(.2)", "translate(-100px,12px) scale(.62)", "scale(2.8) rotate(-20deg)", "translate(65px,-40px) skew(-25deg)"];
    const reacts = ["translate(14px,-6px) skew(-18deg)", "translateX(18px) scaleX(.6)", "rotate(90deg) scale(.7)", "translateY(14px) scaleY(.54)", "rotate(-18deg) scale(1.25)", "rotate(155deg)", "translate(19px,-9px) scaleX(1.2)", "scale(1.35) rotate(14deg)", "translate(-7px,9px) skew(20deg)"];
    const animate = (node, keys, delay, duration) => {
      const a = node.animate(keys, { duration, delay, fill: "both", easing: "linear" });
      if (at !== null) {
        a.pause();
        a.currentTime = at * total;
      }
    };
    const sign = art.querySelector(".sign");
    const ease = "cubic-bezier(.18,.79,.21,1)";
    const rest = { transform: "none", opacity: 1 };
    animate(sign, launch2 ? [{ transform: starts[i], opacity: 0, easing: ease }, { transform: "scale(1.12,.89)", opacity: 1, offset: 0.38, easing: ease }, rest] : [rest, { transform: reacts[i], offset: 0.42, easing: ease }, rest], 0, total * 0.84);
    art.querySelectorAll(".letter").forEach((letter, k) => {
      const delay = launch2 ? 0.18 + 0.085 * k : k * 0.065;
      const push = i < 3 ? `translateX(${(k + 1) * 4}px) skewX(-16deg)` : i < 6 ? "translateY(-9px) scaleY(.8)" : `rotate(${k % 2 ? 13 : -13}deg) translateY(-7px)`;
      animate(letter, launch2 ? [{ transform: i < 3 ? "perspective(90px) rotateY(-90deg)" : i < 6 ? "translateY(54px)" : "translate(-40px,10px) skewX(-33deg)", opacity: 0, easing: ease }, { transform: push, opacity: 1, offset: 0.54, easing: ease }, rest] : [rest, { transform: push, opacity: 0.75, offset: 0.4, easing: ease }, rest], delay * total, total * (launch2 ? 0.48 : 0.74));
    });
    if (at === null) measure(tile, total, kind);
  }
  function meter() {
    return '<output class="meter">Avg — ms &nbsp; Worst — ms</output>';
  }
  function measure(scope, ms, label = "") {
    const out = scope.querySelector(".meter");
    if (!out) return;
    const token = /* @__PURE__ */ Symbol();
    out.run = token;
    if (reduce.matches) {
      out.textContent = "Reduced motion · instant";
      return;
    }
    const started = performance.now();
    let count = 0, worst = 0, first;
    out.textContent = "Measuring…";
    let prev;
    function sample(now) {
      if (out.run !== token || !out.isConnected) return;
      if (prev !== void 0) {
        count++;
        worst = Math.max(worst, now - prev);
      } else first = now;
      prev = now;
      if (now - started < ms || count < 2) {
        requestAnimationFrame(sample);
        return;
      }
      const avg = (now - first) / count;
      out.textContent = `Avg ${avg.toFixed(2)} ms · Worst ${worst.toFixed(2)} ms`;
      out.dataset.report = JSON.stringify([label, count, +avg.toFixed(2), +worst.toFixed(2)]);
    }
    requestAnimationFrame(sample);
  }
  function intro(title, copy) {
    return `<div class="intro"><div><small>JADOS &nbsp;/&nbsp; ${page === "agent" ? "COACH" : page === "logos" ? "IDENTITY" : page === "demos" ? "GENERATIVE UI" : "ONBOARDING"}</small><h1>${title}</h1></div><p>${copy}</p></div>`;
  }
  function announce(text) {
    const box = document.getElementById("liveAnnounce");
    if (!box || !text) return;
    box.textContent = "";
    requestAnimationFrame(() => {
      box.textContent = text;
    });
  }
  function markFor(d) {
    return { a: 0, b: 3, c: 6 }[d] ?? 6;
  }
  function studioPage() {
    return `<div class="wrap studio c">${{ logos: logoPage, onboarding: onPage, agent: agentPage, demos: demoPage }[page]()}</div>`;
  }
  function tool(cmd, html, label = "", cls = "", attrs = "") {
    return `<button type="button" class="${cls}" data-tool="${cmd}" ${label ? 'aria-label="' + label + '"' : ""} ${attrs}>${html}</button>`;
  }
  function device(content, cls = "") {
    return `<div class="phone kit workPhone ${cls}">${statusBar()}<div class="live">${content}</div><div class="shade" hidden></div><i class="homeBar" aria-hidden="true"></i></div>`;
  }
  function setHash(key) {
    if (location.hash.slice(1) !== key) location.hash = key;
  }
  function palette() {
    return `<div class="palette" role="group" aria-label="Expression">${handles.map((d) => tool("color-" + d, brand[d].title, "", d, `aria-pressed="${d === "c"}"`)).join("")}</div>`;
  }
  function sidebar(title, content) {
    return `<aside class="desk"><small>${title}</small>${content}</aside>`;
  }
  function subhead(name, txt) {
    return `<div class="subhead"><small>${name}</small><p>${txt}</p></div>`;
  }
  function focusPoint(root) {
    const node = root.querySelector("[data-focus]");
    if (node) {
      node.tabIndex = -1;
      node.focus({ preventScroll: true });
    }
  }
  function markActive(root, cmd) {
    if (!root) return;
    root.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.tool === cmd));
  }
  document.addEventListener("keydown", (e) => {
    if (["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", " "].includes(e.key)) document.body.classList.add("kbd");
  }, true);
  document.addEventListener("pointerdown", () => document.body.classList.remove("kbd"), true);
  const firstRun = ["Welcome", "Your setup", "Training goal", "Food rules", "Your foods", "Health access", "Community", "Your tribe", "Review", "Ready"];
  let screenNo = 0;
  let setupNotice = "";
  let retryingFood = false;
  const setup = { days: 3, avoid: [], likes: [], access: "available", health: [], adult: false, tribe: "Private", goal: "Strength" };
  function saveSetup() {
  }
  const foodGroups = { Protein: ["Chicken", "Tofu", "Salmon", "Eggs"], Carbs: ["Rice", "Oats", "Berries", "Bread"], Fats: ["Avocado", "Olive oil", "Peanuts", "Tahini"] };
  function onPage() {
    return `${intro("First run", "Build a private plan and choose whether to join Community. Explore a sample profile without changing your settings.")}
 <div class="workbench firstRun">${sidebar("FLOW PREVIEW", `<div class="stepList">${firstRun.map((s, i) => tool("go-" + i, `<span>${two(i + 1)}</span>${s}${icon("next", 16)}`)).join("")}</div>${palette()}`)}
 ${device("", "setupPhone")}<aside class="instrument"><div id="setupSummary"></div>${meter()}
 <div class="testAccess"><small>FOOD ACCESS PREVIEW</small>${choices(["Ready", "Review", "Offline"], "access", 0)}</div>
 ${subhead("PRIVACY", "Health is optional. Choosing a tribe never publishes your meals or training history.")}
 </aside></div>`;
  }
  function setupButton(name, which, selected, sub = "") {
    return tool(which, `<span>${name}${sub ? "<small>" + sub + "</small>" : ""}</span><i>${selected ? icon("check", 16) : ""}</i>`, "", "pickSetup", `aria-pressed="${selected}"`);
  }
  function checklist() {
    return [["Basics", "Set your weekly training goal."], ["Foods", "Check your rules and pick favourites."], ["Profile", "Choose Health access and privacy."]].map(([name, desc], i) => `<div class="checkItem"><i>${screenNo > [2, 4, 7][i] ? icon("check", 20) : i + 1}</i><div><b>${name}</b><span>${desc}</span></div></div>`).join("");
  }
  function goal() {
    return `<h2>How often do you want to train?</h2><p>Start with a week that fits your schedule.</p>
 ${choices(["Strength", "Running", "Both"], "goal", ["Strength", "Running", "Both"].indexOf(setup.goal))}
 <div class="stepNumber">${tool("less", "−", "One less day", "", setup.days === 1 ? "disabled" : "")}<div aria-live="polite"><b>${setup.days}</b><small>${setup.days === 1 ? "DAY" : "DAYS"} / WEEK</small></div>${tool("more", "+", "One more day", "", setup.days === 7 ? "disabled" : "")}</div>
 <div class="goalGraph">${seq(7, (i) => `<i class="${[0, 3, 5, 1, 4, 2, 6].slice(0, setup.days).includes(i) ? "lit" : ""}">${"MTWTFSS"[i]}</i>`)}</div>`;
  }
  function foodRules() {
    return `<h2>What should we leave out?</h2><p>Hide these foods from the starter list and block them in Dash swaps.</p>
 ${["Soy", "Fish", "Eggs", "Peanuts", "Wheat"].map((x) => setupButton(x, "avoid-" + x, setup.avoid.includes(x))).join("")}
 <p>Check labels yourself. Filters can’t check cross-contact.</p>`;
  }
  function foodChoices() {
    if (retryingFood) return `<div class="thinking"><div>${orb()}${dashFace("search")}</div><h3>Checking connection…</h3><p>Keeping your saved food rules.</p></div>`;
    if (setup.access !== "available") return `<div class="welcomeDash">${dashFace(setup.access === "offline" ? "error" : "unsure")}</div><h2>${setup.access === "review" ? "Review your rules." : "Food check unavailable."}</h2><p>${setup.access === "review" ? "Confirm your exclusions before choosing foods." : "You look offline. Check your connection and try again—your choices are still here."}</p>`;
    return `<h2>What do you like?</h2><p>Pick a few favourites or skip this step.</p>${setup.avoid.length ? `<div class="rulePill">${icon("check", 14)} Hiding: ${setup.avoid.join(", ")}</div>` : ""}${Object.entries(foodGroups).map(([kind, items]) => `<div class="foodGroup"><b>${kind}</b><div>${items.filter((x) => !setup.avoid.includes({ Tofu: "Soy", Salmon: "Fish", Bread: "Wheat" }[x] || x)).map((x) => tool("food-" + x, x, "", "", `aria-pressed="${setup.likes.includes(x)}"`)).join("") || "<p>No matching picks.</p>"}</div></div>`).join("")}`;
  }
  function healthAccess() {
    return `<h2>Bring in your activity.</h2><p>Choose what JADOS can read from HealthKit on iPhone. You can skip this and log manually.</p>
 <div class="healthHero">${dashFace("look")}${wave(31)}</div>
 ${["Steps", "Workouts", "Sleep"].map((x) => setupButton(x, "health-" + x, setup.health.includes(x))).join("")}
 <p>Private to you. This preview reads no device data. JADOS doesn’t provide medical advice.</p>`;
  }
  function summaryView() {
    return `<div class="guideLine">${dashFace("done")}<b>Dash</b></div><h2>Your first week.</h2>
 <div class="resultNumber"><b>${30 * setup.days}</b><small> training minutes</small></div>
 <details><summary>How did you calculate that?</summary><p>${setup.days} × 30 minutes, based on your goal. Adjust your days any time.</p></details>
 ${[setup.goal + " · " + setup.days + " days", setup.avoid.join(", ") || "No exclusions", setup.likes.join(", ") || "Choose later", setup.health.join(", ") || "Manual logging", setup.adult ? setup.tribe : "Private"].map((x, i) => tool("go-" + [2, 3, 4, 5, 6][i], `<b>${["Goal", "Avoid", "Foods", "Health", "Profile"][i]}</b><span>${x}</span>${icon("next", 16)}`, "", "editRow")).join("")}`;
  }
  function introContent(i) {
    switch (i) {
      case 0:
        return `<div class="splash">${scene(chosenArt)}${markArt(markFor(chosenArt))}<div class="splashFoot"><small>FOOD, FITNESS & HEALTH</small><h2>Make it yours.</h2></div></div>
 <div class="benefits">${[["foods", "Turn a post into dinner."], ["weight", "Build a week around your time."], ["group", "Choose what your circle sees."]].map(([ic, txt]) => `<div>${icon(ic, 20)}${txt}</div>`).join("")}</div>`;
      case 1:
        return `<div class="welcomeDash">${dashFace("idle")}</div><h2>Hi, I’m Dash.</h2><p>I’ll help you build a plan. You choose what I can use.</p>${checklist()}`;
      case 2:
        return goal();
      case 3:
        return foodRules();
      case 4:
        return foodChoices();
      case 5:
        return healthAccess();
      case 6:
        return `<h2>Join your circle?</h2><p>Community is for adults aged 18 and over. You can keep using your planner privately.</p>
 <div class="socialDemo">${seq(5, (i2) => avatar(i2))}</div>
 ${setupButton("I’m 18 or older", "adult", setup.adult, "Required for Community only.")}<p>Joining is optional. Your health data and meal log stay private.</p>`;
      case 7:
        return `<h2>Sweet or Salty?</h2><p>Pick a tribe for your Community profile or stay private.</p><div class="tribeDemo">${tribe()}</div>
 ${["Sweet", "Salty"].map((x, k) => setupButton(x, "tribe-" + x, setup.tribe === x, "Just A Dash Of " + (k ? "Salt" : "Sugar"))).join("")}`;
      case 8:
        return summaryView();
      case 9:
        return `<div class="welcomeDash">${dashFace("done")}</div><h2>You’re set.</h2><p>${setup.adult && setup.tribe !== "Private" ? "Welcome to the " + setup.tribe + " tribe." : "Your profile is private."}</p>
 <div class="launchTip">${icon("today")}<h3>Start in Today</h3><p>Check your log or ask Dash to change dinner. Nothing posts automatically.</p></div>
 <div class="miniDock" aria-hidden="true">${["today", "foods", "plus", "coach", "person"].map((ic) => icon(ic)).join("")}</div>`;
    }
  }
  function drawSetup(n, focus = false) {
    n = Math.max(0, Math.min(9, n));
    setupNotice = "";
    if (n === 7 && !setup.adult) {
      n = 6;
      setupNotice = "Confirm 18+ to pick a Community tribe, or stay private.";
    }
    if (n > 4 && setup.access !== "available") {
      n = 4;
      setupNotice = setup.access === "offline" ? "Reconnect or switch Food access to Ready to continue." : "Confirm your food rules first to continue.";
    }
    screenNo = n;
    const active = document.querySelector(".setupPhone .live");
    const label = ["Get started", "Set my goal", "Continue", "Check food choices", retryingFood ? "Checking…" : setup.access === "review" ? "Review food rules" : setup.access === "offline" ? "Retry" : "Continue", setup.health.length ? "Use selected data" : "Continue without Health", "Choose a tribe", setup.tribe === "Private" ? "Choose a tribe" : "Join " + setup.tribe, "Finish setup", "Open Today"][n];
    const top = n === 0 ? "" : `<div class="setupTop">${tool("back", icon("back"), "Previous step")}<b>${firstRun[n] || "Ready"}</b><small>${two(n)} / 09</small></div><div class="lineProgress" aria-hidden="true">${seq(9, (i) => `<i class="${i < n ? "lit" : ""}"></i>`)}</div>`;
    const notice = setupNotice ? `<p class="stepNotice" role="alert">${setupNotice}</p>` : "";
    active.innerHTML = `<div class="setupStep s${n}">${top}<div class="setupScroll"><div class="stepContent">${notice}${introContent(n)}</div></div><div class="setupBottom">
 ${n === 9 ? `<a class="mainAction" href="demos.html?${chosenArt}#today">Open Today ` + icon("arrow", 18) + "</a>" : primary("next", label + icon("arrow", 18), retryingFood || n === 6 && !setup.adult || n === 7 && setup.tribe === "Private")}
 ${[6, 7].includes(n) ? tool("private", "Stay private") : n === 5 && setup.health.length ? tool("skiphealth", "Skip Health access") : n === 0 ? "<small>Sample profile · No sign-in needed</small>" : ""}</div></div>`;
    if (focus) {
      const h = active.querySelector("h2");
      if (h) {
        h.dataset.focus = "";
        h.tabIndex = -1;
        h.focus({ preventScroll: true });
      }
    }
    markActive(document.querySelector(".stepList"), "go-" + n);
    markActive(document.querySelector(".testAccess .options"), "access-" + ["available", "review", "offline"].indexOf(setup.access));
    document.querySelector("#setupSummary").innerHTML = `<small>YOUR SETUP</small>${checklist()}<div class="setupReceipt">${row("Training", setup.days + " days") + row("Avoid", setup.avoid.length ? setup.avoid.join(", ") : "None") + row("Foods", setup.likes.length + " picks") + row("Health", setup.health.length + " selected") + row("Profile", setup.tribe)}</div>`;
    if (focus) announce(setupNotice || `Step ${n + 1} of 10: ${firstRun[n]}. ${active.querySelector("h2")?.textContent || ""}`);
  }
  function setupAction(cmd) {
    const [key, x] = cmd.split("-");
    const flip = (list, v) => list.includes(v) ? list.filter((z) => z !== v) : list.concat(v);
    if (key === "go") {
      drawSetup(+x, true);
      return;
    }
    if (key === "next") {
      if (screenNo === 4 && setup.access !== "available") {
        const review = setup.access === "review";
        if (review) {
          setup.access = "available";
          drawSetup(3, true);
          return;
        }
        retryingFood = true;
        drawSetup(4);
        announce("Checking connection…");
        setTimeout(() => {
          retryingFood = false;
          setup.access = "available";
          drawSetup(4, true);
          announce("Food check ready.");
        }, reduce.matches ? 0 : 650);
        return;
      }
      drawSetup(screenNo + 1, true);
      return;
    }
    if (key === "back") {
      drawSetup(screenNo === 8 && setup.tribe === "Private" ? 6 : screenNo - 1, true);
      return;
    }
    if (key === "private") {
      setup.adult = false;
      setup.tribe = "Private";
      drawSetup(8, true);
      announce("Staying private. Skipped tribe selection.");
      return;
    }
    if (key === "skiphealth") {
      setup.health = [];
      drawSetup(6, true);
      announce("Skipped Health access.");
      return;
    }
    if (key === "access") {
      setup.access = ["available", "review", "offline"][x];
      retryingFood = false;
      drawSetup(4, true);
      return;
    }
    if (key === "goal") {
      setup.goal = ["Strength", "Running", "Both"][x];
      announce("Goal set to " + setup.goal);
    }
    if (key === "less") {
      setup.days = Math.max(1, setup.days - 1);
      announce(setup.days + " days per week");
    }
    if (key === "more") {
      setup.days = Math.min(7, setup.days + 1);
      announce(setup.days + " days per week");
    }
    if (key === "adult") {
      setup.adult = !setup.adult;
      setup.tribe = "Private";
      announce(setup.adult ? "18 or older confirmed" : "18 or older unchecked");
    }
    if (key === "tribe") {
      setup.tribe = setup.tribe === x ? "Private" : x;
      announce("Tribe: " + setup.tribe);
    }
    if (key === "health") {
      setup.health = flip(setup.health, x);
      announce(x + (setup.health.includes(x) ? " selected" : " deselected"));
    }
    if (key === "avoid") {
      setup.avoid = flip(setup.avoid, x);
      setup.likes = setup.likes.filter((z) => !setup.avoid.includes({ Tofu: "Soy", Salmon: "Fish", Bread: "Wheat" }[z] || z));
      const hidden = { Soy: "Tofu", Fish: "Salmon", Wheat: "Bread" }[x];
      announce(setup.avoid.includes(x) ? `${x} excluded${hidden ? " · " + hidden + " hidden" : ""}` : `${x} allowed`);
    }
    if (key === "food") {
      setup.likes = flip(setup.likes, x);
      announce(x + (setup.likes.includes(x) ? " picked" : " removed"));
    }
    saveSetup();
    const top = document.querySelector(".setupScroll").scrollTop;
    drawSetup(screenNo);
    document.querySelector(".stepContent").style.animation = "none";
    document.querySelector(".setupScroll").scrollTop = top;
    document.querySelector('[data-tool="' + cmd + '"]')?.focus({ preventScroll: true });
  }
  const modes = [
    ["idle", "Idle", "What caught your eye?", "Open the post you want to ask about.", "star", "#fee5bd"],
    ["listen", "Listening", "I’m listening.", "Tap again to finish. This preview uses a sample question.", "wave", "#83f7cb"],
    ["look", "Looking", "I see the bowl.", "Only this recipe and its caption are in view.", "scan", "#ffcf6c"],
    ["think", "Thinking", "Checking your swaps…", "Comparing portions and your saved food choices.", "dots", "#c6caff"],
    ["search", "Researching", "Reading 3 recipes…", "Checking cook times and prices in saved posts.", "search", "#87dfff"],
    ["act", "Acting", "Updating your list…", "Combining duplicates with your pantry items.", "plus", "#f2ff16"],
    ["done", "Done", "Four items added.", "Your pantry already had rice. Undo is available.", "check", "#93ffc2"],
    ["unsure", "Unsure", "Which bowl?", "There are two recipes in this post. Pick one to continue.", "coach", "#ffc365"],
    ["error", "Error", "The post didn’t load.", "Nothing changed. Try again or choose another post.", "repeat", "#ff957f"]
  ];
  function dashFace(key = "idle") {
    const id = uid(), mode = modes.find((x) => x[0] === key) || modes[0];
    const eyes = {
      idle: "M43 48v12M61 48v12",
      listen: "M42 46v15M62 46v15",
      look: "M49 48v12M66 48v12",
      think: "M39 44v6M57 44v6",
      search: "M42 47v12M61 47v12",
      act: "M39 47l8 6-8 6M56 47l8 6-8 6",
      done: "M36 56Q41 44 46 56M57 56Q62 44 67 56",
      unsure: "M39 50v9M60 44v15",
      error: "M37 48l10 10m0-10-10 10m20-10 10 10m0-10L57 58"
    };
    return `<span class="dashFace s-${key}" style="--iris:${mode[5]}" aria-hidden="true">${vector("0 0 104 104", `<defs>
 <radialGradient id="${id}eye" cx=".4" cy=".27" r=".78"><stop stop-color="#fff"/><stop offset=".43" stop-color="#fffdf2"/><stop offset=".8" style="stop-color:var(--tint)"/><stop offset="1" style="stop-color:var(--dash-edge,#fb681e)"/></radialGradient>
 <linearGradient id="${id}rim" x2=".75" y2="1"><stop stop-color="white"/><stop offset=".53" style="stop-color:var(--tint)"/><stop offset="1" style="stop-color:var(--dash-edge,#ff5b1b)"/></linearGradient></defs>
 <g class="satellite"><ellipse cx="52" cy="52" rx="48" ry="46" stroke="url(#${id}rim)" stroke-width="1.4" stroke-dasharray="206 17 32 40"/><circle r="4" cx="10" cy="30" style="fill:var(--tint)"/></g>
 <g class="kernel"><path d="M52 11C82 11 97 39 91 63C88 81 71 92 56 92C26 95 7 74 12 49C15 28 29 12 52 11Z" fill="url(#${id}eye)"/><path d="M24 40Q35 16 57 18" stroke="white" stroke-linecap="round" stroke-width="4" opacity=".8"/>
 <path class="dashEyes" d="${eyes[key]}" stroke="#20170e" stroke-linecap="round" stroke-linejoin="round" stroke-width="7.4"/></g>`)} </span>`;
  }
  function dashIsland(key) {
    const m = modes.find((x) => x[0] === key);
    return `${dashFace(key)}<span style="color:${m[5]}">${icon(m[4], 16)}</span>`;
  }
  let currentAgentMode = "idle";
  function agentPage() {
    return `${intro("Meet Dash", "One face travels from the post to the island. Pick a state to see what Dash knows and what you can do next.")}
 <section class="workbench">${sidebar("09 STATES", `<div class="modeList">${modes.map(([k, n, , , ic, tint], i) => tool("mood-" + k, `<span style="color:${tint}">${icon(ic, 19)}</span>${n}<small>${two(i + 1)}</small>`)).join("")}</div>${palette()}`)}
 ${device("", "agentPhone")}
 <aside class="instrument">${tool("cycle", icon("play", 17) + " Play all states", "", "playAll")}${meter()}
 ${subhead("IN THE ISLAND", "Two eyes stay visible while Dash works. A symbol and text identify each state without relying on colour.")}
 <div class="miniOrbit" aria-hidden="true">${modes.map(([k]) => dashFace(k)).join("")}</div>
 ${subhead("IN A POST", "The context chip shows which post is attached. Remove it to stop sharing that post with Dash.")}
 <a class="paperLink" href="demos.html">Try the five examples ${icon("arrow", 18)}</a></aside></section>
 <section class="placement"><h2>Where Dash lives</h2>
 ${[["Community", "In the action row below a post. Only the selected post travels with your question."], ["Recipe", "Beside Save. Review a private copy before changing any ingredients."], ["Today", "Above the next meal. A swap changes the plan and leaves logged meals alone."], ["Coach", "In the voice orb and the header. Tap the source to see exactly what informed the answer."], ["Cook & lock", "In the island beside the timer. Hide the daily score while keeping the cook timer and active run visible."]].map(([k, v]) => row("<b>" + k + "</b>", v)).join("")}</section>`;
  }
  function drawAgent(k, move = false, focusTarget = null) {
    currentAgentMode = k;
    const mode = modes.find((x) => x[0] === k) || modes[0], root = document.querySelector(".agentPhone"), busy = ["search", "act", "think"].includes(k);
    markActive(document.querySelector(".modeList"), "mood-" + k);
    root.querySelector(".island").innerHTML = dashIsland(k);
    const q = "?" + chosenArt;
    root.querySelector(".live").innerHTML = `<div class="dashTitle">dash<span>.</span></div>
 <div class="horizon ${busy ? "working" : ""}">${orb()}${dashFace(k)}</div>
 <div class="stateName" style="color:${mode[5]}">${icon(mode[4], 18)} ${mode[1]}</div>
 <div class="agentCopy"><h2 data-focus>${mode[2]}</h2><p>${mode[3]}</p></div>
 <div class="agentTask">${k === "unsure" ? `<a href="demos.html${q}#swap">Pork & lime ${icon("arrow", 18)}</a><a href="demos.html${q}#basket">Salmon rice ${icon("arrow", 18)}</a>` : k === "error" ? tool("mood-look", icon("repeat", 18) + " Try again") : `<a href="demos.html${q}#${["act", "done"].includes(k) ? "basket" : k === "search" ? "research" : "swap"}">${icon("launch", 18)} Open example</a>`}</div>
 <div class="stateStepper">${tool("mood-" + modes[(modes.indexOf(mode) + 8) % 9][0], icon("back"), "Previous state", "stepPrev")}<span>${two(modes.indexOf(mode) + 1)} / 09</span>${tool("mood-" + modes[(modes.indexOf(mode) + 1) % 9][0], icon("next"), "Next state", "stepNext")}</div>`;
    if (focusTarget === "prev") root.querySelector(".stepPrev")?.focus({ preventScroll: true });
    else if (focusTarget === "next") root.querySelector(".stepNext")?.focus({ preventScroll: true });
    else if (focusTarget === "heading") focusPoint(root);
    if (move) {
      announce(`Dash state ${modes.indexOf(mode) + 1} of 9, ${mode[1]}: ${mode[2]} ${mode[3]}`);
      measure(document, 0.58 * 1e3, k);
    }
  }
  const examples = [
    ["swap", "Remix a recipe", "Pork & lime bowl", "@jo.table", "How can I make this without pork?", "foods", "Private recipe", "Make my copy", "Saved private copy"],
    ["plan", "Build a program", "Hill day · week 4", "@ari.moves", "Can you build me a program like his? I want to look like that.", "weight", "Weekly program", "Add to my week", "Added to your week"],
    ["basket", "Shop a post", "Salmon rice bowl", "@ari.moves", "This looks so good! Add these ingredients to my grocery list.", "plus", "Groceries", "Add to groceries", "Added to groceries"],
    ["research", "Quick research", "After-run ideas", "Saved recipes", "Which of my saved bowls takes the least time and costs under $8?", "search", "Saved recipes", "Save winner", "Winner saved"],
    ["today", "Change dinner", "Dinner · 6:30 PM", "Private · Today", "I have 10 minutes. Change dinner to something quicker.", "timer", "Tonight’s plan", "Change dinner", "Tonight updated"]
  ];
  const recipes = [
    ["Chili tofu bowl", 10, "$5.20", 26, 510, "@rae.active", "Ready rice, baked tofu, chili oil and slaw.", "Soy"],
    ["Salmon rice bowl", 25, "$7.40", 42, 620, "@ari.moves", "Salmon, rice, spinach, lime and scallions.", "Fish"],
    ["Pork & lime bowl", 20, "$8.60", 36, 650, "@jo.table", "Pork, jasmine rice, chili, greens and lime.", ""]
  ];
  const groceries = [["Salmon", 150, "g"], ["Spinach", 50, "g"], ["Lime", 1, ""], ["Scallions", 2, ""], ["Rice", 90, "g"]];
  let example = 0;
  let step = 0;
  let walk = 0;
  let opts;
  let chosenArt = "c";
  let demoConn = "online";
  const receipts = {};
  function defaults() {
    return { choice: 0, budget: 8, serves: 1, picks: [true, true, true, true, false], days: 3, opened: -1, question: "", detached: false, fishSwap: false };
  }
  function miniFood(n) {
    const art = dish();
    if (n === 1) return art;
    const start = art.indexOf('<g transform="rotate(-34'), end = art.indexOf('<g transform="translate(312');
    if (n === 3) return art.slice(0, start) + `<g transform="rotate(-21 190 215)">${seq(5, (i) => `<path d="M${45 + i * 57} 142q22 -20 49 4l-3 146q-25 30 -56 3Z" fill="#ffc07b" stroke="#984320" stroke-width="6"/>`)}<path d="M36 194H337M36 244H337" stroke="#8d4719" stroke-width="8" stroke-dasharray="12 5"/></g>` + art.slice(end);
    if (n === 4) return art.slice(0, start) + `<g transform="rotate(23 195 210)"><rect x="105" y="70" width="182" height="302" rx="38" fill="#f7ce8d" stroke="#a45921" stroke-width="6"/><ellipse cx="196" cy="108" rx="87" ry="48" fill="#bc762e"/>${seq(19, (i) => `<ellipse cx="${133 + i * 27 % 123}" cy="${86 + i * 17 % 42}" rx="16" ry="11" fill="${i % 3 ? "#641827" : "#82b033"}"/>`)}<path d="M116 181L268 245M119 249L269 312" stroke="#bb783e" stroke-width="10"/></g>` + art.slice(end);
    const topping = seq(n === 0 ? 12 : 7, (j) => {
      const x = n === 0 ? 76 + j % 4 * 64 : 47 + j * 42, y = n === 0 ? 126 + Math.floor(j / 4) * 66 : 136 + Math.sin(j) * 12;
      return n === 0 ? `<g transform="translate(${x} ${y}) rotate(${j * 39 % 25 - 12})"><path d="M0 0h50l6 11v46H5L-3 42Z" fill="#9c3e14"/><rect width="51" height="46" rx="5" fill="${j % 2 ? "#ffce7d" : "#e29a43"}" stroke="#be642b" stroke-width="4"/><path d="M9 8L5 39M24 8L20 39M40 8L36 39" stroke="#8a481a" stroke-width="5" opacity=".6"/></g>` : `<g transform="translate(${x} ${y})"><path d="M0 2Q24 -21 45 4L34 173Q-2 193 -8 153Z" fill="#74341b" stroke="#3e1b12" stroke-width="6"/><path d="M2 9Q22 -13 40 9L27 164Q10 178 0 151Z" fill="#d37b56"/><path d="M9 9L4 142M32 12L23 151" stroke="#ffbf87" stroke-width="6"/><path d="M-2 33L39 50M-3 77L34 94M-5 125L32 142" stroke="#833412" stroke-width="7"/></g>`;
    });
    return art.slice(0, start) + `<g transform="rotate(-24 195 210)">${topping}</g>` + art.slice(end);
  }
  function foodPic(n) {
    return `<span class="foodPic">${miniFood(n)}</span>`;
  }
  function demoPage() {
    return `${intro("Ask Dash", "Start with a post or your next meal. Ask the suggested question, edit the answer and decide what to keep.")}
 <section class="workbench demoSpace">
 ${sidebar("05 INTERACTIVE EXAMPLES", `<div class="exampleList">${examples.map(([id, title, source, , , ic]) => tool("ex-" + id, `<span>${icon(ic, 20)}</span><div><b>${title}</b><small>${source}</small></div>${icon("next", 17)}`)).join("")}</div>${palette()}`)}
 ${device("", "demoPhone")}
 <aside class="instrument"><div class="walkControls">${tool("walk", icon("play", 18) + " Play walkthrough", "", "playAll")}${tool("reset", icon("repeat", 18), "Reset example")}</div>${meter()}<div id="receipt"></div></aside></section>
 <p class="disclosure">Interactive mockup · Answers use example posts and preferences. Everything stays in this tab. Check quantities and ingredients before using a suggestion.</p>`;
  }
  function demoSource() {
    const [id, , title, author] = examples[example], img = example === 0 ? 2 : 1;
    const next = receipts[4] ? receipts[4].choice ? ["Bean & lime wrap", "8 min · 480 kcal", 4] : ["Chili tofu bowl", "10 min · 510 kcal", 0] : ["Salmon rice bowl", "25 min · 620 kcal", 1];
    if (id === "today") return `<div class="todaySource"><div class="row">${logo(chosenArt)}<b>Today</b></div>${score()}${nutrition()}<div class="row mealHero">${foodPic(next[2])}<div><small>Next · 6:30 PM</small><h3>${next[0]}</h3><span>${next[1]}</span></div></div></div>`;
    if (id === "research") return `<div class="collection"><div class="row">${logo(chosenArt)}${icon("save")}</div><h2>After-run ideas</h2><p>3 recipes saved from your circle</p>${[1, 2, 0].map((j) => dishRow(j)).join("")}</div>`;
    const plan = id === "plan";
    return `<div class="postHero ${id}">${plan ? scene(chosenArt) : miniFood(img)}
 <div class="creator">${avatar(plan || example === 2 ? 3 : 6)}<div><b>${author}</b><small>${plan ? "Eastside Run Club" : "Salty · Recipe"}</small></div></div>
 <div class="sourceFooter"><small>${plan ? "TRAINING LOG / 04" : "KITCHEN / " + (example === 0 ? "11" : "07")}</small><h2>${title}</h2></div></div>
 <div class="facts">${(plan ? [["4", "days / week"], ["45", "min / day"], ["2", "hill days"]] : [[recipes[img][1], "minutes"], [recipes[img][4], "kcal"], [recipes[img][3] + " g", "protein"]]).map(([v, t]) => `<div><b>${v}</b><small>${t}</small></div>`).join("")}</div>
 <p class="sourceBlurb">${plan ? "Two days on the hills, two in the gym. I cook a batch of rice bowls on Sunday." : recipes[img][6]}</p>`;
  }
  function dishRow(i, rank = false, blocked = false) {
    const [name, min, cost, , , author, , allergen] = recipes[i];
    return `<div class="dishRow ${blocked ? "blockedRow" : ""}">${rank ? "<b>" + two(rank) + "</b>" : ""}${foodPic(i)}<div><b>${name}</b><small>${author}${blocked ? " · Blocked (" + allergen + ")" : ""}</small></div><div><b>${min} min</b><small>${cost}</small></div></div>`;
  }
  function contextChip() {
    const [, , source] = examples[example];
    if (opts.detached) return tool("attach", icon("plus", 16) + " Attach " + source, "", "attached");
    return `<div class="attachWrap">${tool("source", icon("scan", 17) + "<span>Viewing · " + source + "</span>", "Return to " + source, "attached")}${tool("detach", icon("x", 16), "Remove context")}</div>`;
  }
  function primary(cmd, text, disabled = false) {
    return tool(cmd, text, "", "mainAction", disabled ? "disabled" : "");
  }
  function choices(labels, key = "choice", selected = opts.choice, disabledIdx = []) {
    return `<div class="options" role="group">${labels.map((label, i) => {
      const dis = disabledIdx.includes(i);
      return tool(key + "-" + i, label, "", dis ? "optBlocked" : "", `aria-pressed="${selected === i}"${dis ? ' disabled aria-disabled="true"' : ""}`);
    }).join("")}</div>`;
  }
  function setDemo(id) {
    clearInterval(walk);
    walk = 0;
    example = Math.max(0, examples.findIndex((x) => x[0] === id));
    opts = structuredClone(receipts[example] || defaults());
    enforceFoodRules();
    renderDemo(receipts[example] ? 4 : 0);
  }
  function enforceFoodRules() {
    if (!opts) return;
    const noSoy = setup.avoid.includes("Soy");
    if (example === 0 && noSoy && opts.choice === 1) opts.choice = 0;
    if (example === 4 && noSoy && opts.choice === 0) opts.choice = 1;
  }
  function swapData() {
    const noSoy = setup.avoid.includes("Soy");
    const idx = noSoy && opts.choice === 1 ? 0 : opts.choice;
    if (idx === 0) return ["Chicken & lime", 570, 44, 68, 13, "135 g chicken thigh", noSoy ? "Keep the lime marinade (skip soy sauce—use lime + sea salt)." : "Keep the lime marinade. Use the same cut size for a similar bite.", 3, "poultry"];
    if (idx === 1) return ["Tofu & lime", 510, 26, 70, 14, "170 g firm tofu", "Pat the tofu dry so the citrus glaze sticks. Contains soy.", 0, "soy"];
    return ["Black beans & lime", 520, 22, 82, 9, "180 g black beans", "Warm seasoned black beans with lime zest and greens. Pork-free and soy-free.", 4, "beans"];
  }
  function swapAnswer(saved) {
    const noSoy = setup.avoid.includes("Soy");
    const [name, kcal, protein, carb, fat, swap, why, pic, cls] = swapData();
    const activeChoice = noSoy && opts.choice === 1 ? 0 : opts.choice;
    return `${noSoy ? `<div class="ruleAlert">${icon("check", 15)} Soy rule active · Tofu blocked, showing soy-free swaps.</div>` : ""}
 <div class="customPlate ${cls}">${miniFood(pic)}<div><small>${saved ? "PRIVATE COPY" : "1 PORTION"}</small><h3>${name}</h3></div></div>
 ${saved ? "" : choices(["Chicken", noSoy ? "Tofu (Soy)" : "Tofu", "Black beans"], "choice", activeChoice, noSoy ? [1] : [])}
 <div class="changeLine"><s>150 g pork</s> ${icon("arrow", 16)} <b>${swap}</b></div>
 <div class="diffGrid">${[["kcal", 650, kcal], ["Protein", 36, protein], ["Carbs", 68, carb], ["Fat", 26, fat]].map(([k, old, v], i) => `<div><small>${k}</small><b>${v}${i ? "g" : ""}</b><span>${v === old ? "same" : (v > old ? "+" : "−") + Math.abs(v - old)}</span></div>`).join("")}</div>
 <p>${why}</p><small>Estimates per serving · Check sauce labels for allergens.</small>`;
  }
  function planAnswer(saved) {
    const days = opts.days;
    return `<div class="honestNote">I’ll adapt <b>@ari.moves</b>’s rhythm to your week. I can’t promise his body: genetics, sleep and time differ.</div>
 <div class="programTitle"><span>${days}×</span><div><b>30 min per session</b><small>Beginner · Dumbbells + hills · Rest built in</small></div></div>
 ${saved ? "" : choices(["2 days", "3 days", "4 days"], "days", days - 2)}
 <div class="weekStrip" aria-label="${days} training days selected">${seq(7, (i) => `<div class="${[0, 3, 5, 1].slice(0, days).includes(i) ? "lit" : ""}">${"MTWTFSS"[i]}</div>`)}</div>
 <div class="planItems">${row("Mon", "Full body · Dumbbells · RPE 6")}${days === 4 ? row("Tue", "Easy recovery walk · 25 min") : ""}${row("Thu", "Walk / run · Gentle hills")}${days >= 3 ? row("Sat", "Strength · Core & mobility") : ""}</div>
 <p><b>Meals</b> &nbsp;Berry oats, chicken wrap, lime rice bowl. No crash deficit.</p>
 <p><b>4 weeks</b> &nbsp;Easy pace first. Hills from week 3 if sleep and soreness allow.</p>
 <small>From @ari.moves’s public post. Private metrics never copied.</small>`;
  }
  function basketItems() {
    const noFish = setup.avoid.includes("Fish"), noSoy = setup.avoid.includes("Soy");
    return groceries.map(([item, n, u], i) => {
      if (i === 0 && noFish && opts.fishSwap) return noSoy ? ["Chicken thigh", 135, "g"] : ["Firm tofu", 170, "g"];
      return [item, n, u];
    });
  }
  function basketAnswer(saved) {
    const noFish = setup.avoid.includes("Fish"), noSoy = setup.avoid.includes("Soy");
    const items = basketItems();
    const swapTarget = noSoy ? "chicken thigh" : "firm tofu";
    return `${noFish && !saved ? `<div class="ruleAlert">${icon("scan", 15)} <span>${opts.fishSwap ? `Swapped salmon for ${swapTarget} (Fish rule).` : `Salmon matches your Fish rule.`}</span>${tool("fishswap", opts.fishSwap ? "Undo swap" : "Swap → " + swapTarget, "", "inlineBtn")}</div>` : ""}
 <div class="row basketHead"><h3>${saved ? "Grocery list" : "Shopping for"}</h3>${saved ? "× " + opts.serves : choices(["1", "2", "4"], "serves", [1, 2, 4].indexOf(opts.serves))}</div>
 <div class="grocery">${items.map(([item, n, u], i) => {
      const conflict = i === 0 && noFish && !opts.fishSwap;
      const label = `<span>${opts.picks[i] ? icon("check", 15) : ""}</span>${item}${conflict ? ' <em class="flagTag">Fish rule</em>' : ""}<b>${n * opts.serves} ${u}</b>`;
      return saved ? opts.picks[i] ? `<div>${label}</div>` : "" : tool("pick-" + i, label, item, "", `aria-pressed="${opts.picks[i]}"`);
    }).join("")}</div>
 <p>${opts.picks[4] ? "Buy extra rice." : "Skipped rice. You have 500 g in the pantry."}</p><small>From @ari.moves · Salmon rice bowl</small>`;
  }
  function researchMatches() {
    return recipes.filter((r) => {
      const priceOk = Number(r[2].slice(1)) < opts.budget;
      const safe = !r[7] || !setup.avoid.includes(r[7]);
      return priceOk && safe;
    }).sort((a, b) => a[1] - b[1]);
  }
  function researchAnswer(saved) {
    const matches = researchMatches();
    const gap = matches.length > 1 ? matches[1][1] - matches[0][1] : 0;
    const result = matches.length === 0 ? "No matches" : matches[0][0] + (gap ? " · " + gap + " min faster" : " · " + matches[0][1] + " min");
    const safeFiltered = recipes.filter((r) => r[7] && setup.avoid.includes(r[7])).length;
    return `<h3>${result}</h3><p>${matches.length} of 3 under $${opts.budget}${safeFiltered ? " (respecting your food rules)" : ""}. ${matches.length ? "Sorted by fit, then time." : "Try raising your price limit."}</p>
 ${saved ? "" : choices(["Under $5", "Under $8", "Under $10"], "budget", [5, 8, 10].indexOf(opts.budget))}
 ${matches.length === 0 && !saved ? `<div class="emptyAction">${tool("budget-1", "Try under $8", "", "inlineBtn")}</div>` : ""}
 <div class="researchRows">${[...matches, ...recipes.filter((r) => !matches.includes(r))].map((r, rank) => {
      const i = recipes.indexOf(r), blocked = !!(r[7] && setup.avoid.includes(r[7]));
      return tool("cite-" + i, dishRow(i, rank + 1, blocked), "Inspect source " + (rank + 1) + ", " + r[0], "citation", `aria-expanded="${opts.opened === i}"`) + (opts.opened === i ? `<div class="citationText"><b>Source · ${r[5]} · ${r[0]}</b><br>${r[6]}<br>${r[1]} min · ${r[2]} / serving · ${r[4]} kcal · ${r[3]} g protein${blocked ? "<br><b>Excluded by your " + r[7] + " rule.</b>" : rank === 0 && matches.length ? "<br><b>Top pick:</b> fastest match under $" + opts.budget + "." : ""}</div>` : "");
    }).join("")}</div>
 <small>3 saved sources · Tap any row to inspect the post. Prices are creators’ estimates.</small>`;
  }
  function todayAnswer(saved) {
    const noSoy = setup.avoid.includes("Soy"), noWheat = setup.avoid.includes("Wheat");
    const active = noSoy ? 1 : opts.choice;
    const data = active === 0 ? ["Chili tofu bowl", 510, 26, 10, "Baked tofu, ready rice, chili oil and slaw."] : ["Bean & lime wrap", 480, 23, 8, noWheat ? "Mash black beans with lime in a corn tortilla or lettuce cup (Wheat rule active)." : "Mash black beans with lime. Add slaw and roll."];
    return `${noSoy ? `<div class="ruleAlert">${icon("check", 15)} Soy rule active · Skipped Chili tofu bowl.</div>` : ""}
 <div class="row mealHero">${foodPic(active ? 4 : 0)}<div><small>${saved ? "Tonight" : "Proposed"} · 6:30 PM</small><h3>${data[0]}</h3><b>${data[3]} min · ${data[1]} kcal</b></div></div>
 ${saved ? "" : choices([noSoy ? "Tofu (Soy)" : "Tofu bowl", "Bean wrap"], "choice", active, noSoy ? [0] : [])}
 <p>${data[4]}</p>
 <div class="meterBar" aria-hidden="true"><i></i><i style="width:${100 * data[1] / 2200}%"></i></div>
 <div class="planItems">${row("Already logged", "1,440 kcal") + row("With dinner", (1440 + data[1]).toLocaleString("en-US") + " / 2,200 kcal") + row("Protein with dinner", 98 + data[2] + " g") + row("Time saved", 25 - data[3] + " min")}</div><small>Replacing salmon rice for tonight only.</small>`;
  }
  function traceLines() {
    const rules = setup.avoid.length ? "Applied your food rules: avoid " + setup.avoid.join(", ") : "Checked your food rules · none set";
    return [
      ["Read @jo.table’s post: pork, jasmine rice, chili, greens, lime", "Only the pork changes · the rest stays", rules],
      ["Read @ari.moves’s public post: hill day, week 4", opts.days + " sessions a week with home gear", "Easy pace first · hills from week 3"],
      ["Found " + groceries.length + " ingredients in the recipe", "Rice: 500 g already in your pantry", rules],
      ["Opened your 3 saved bowls", "Compared cook time and price per serving", rules],
      ["Dinner is at 6:30 PM · 1,440 kcal logged today", "2 dinners take 10 minutes or less", rules]
    ][example];
  }
  function answer(done) {
    return [swapAnswer, planAnswer, basketAnswer, researchAnswer, todayAnswer][example](done);
  }
  function summaryChange() {
    const m = researchMatches();
    const activeToday = setup.avoid.includes("Soy") ? 1 : opts.choice;
    return [swapData()[0] + " bowl", opts.days + " days × 4 weeks", opts.picks.filter(Boolean).length + " ingredients", m.length ? m[0][0] + " · " + m[0][1] + " min" : "No matches", activeToday ? "Bean wrap · 8 min" : "Chili tofu · 10 min"][example];
  }
  function escapeText(s) {
    return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  }
  function renderDemo(n, refocus = false) {
    enforceFoodRules();
    step = n;
    const root = document.querySelector(".demoPhone");
    if (root.classList.contains("open")) {
      root.classList.remove("open");
      root.querySelector(".shade").hidden = true;
      root.querySelector(".live").inert = false;
    }
    const [id, , src, author, prompt, , dest, apply, doneHeading] = examples[example];
    const done = n === 4;
    const isFault = demoConn !== "online" && n > 0;
    const key = isFault ? demoConn === "error" ? "error" : "unsure" : opts.detached || opts.unsure ? "unsure" : ["idle", "look", example === 3 ? "search" : "think", "look", "done"][n];
    const msg = isFault ? demoConn === "offline" ? "Offline mode" : "Couldn’t load" : opts.detached ? "Context off" : opts.unsure ? "Unsure" : ["Ask Dash", "Looking at this", "Reading " + (example === 3 ? "3 posts" : "your selection"), "Review with Dash", doneHeading][n];
    const text = escapeText(opts.question || prompt);
    const hint = receipts[example] ? "See saved change · Undo available" : prompt;
    const live = root.querySelector(".live");
    root.querySelector(".island").innerHTML = dashIsland(key);
    let body = "";
    if (!n) {
      body = `${demoSource()}<div class="askSource">${contextChip()}${opts.detached ? "<p>Attach a post to ask about it.</p>" : tool("ask", dashFace("idle") + "<div><b>Ask Dash</b><span>" + hint + "</span></div>" + icon("arrow", 20), "Ask Dash about " + src, "promptCard")}</div>`;
    } else {
      const status = `<div class="dashTop">${tool("source", icon("back"), "Back to post")}${dashFace(key)}<b data-focus>${msg}</b>${tool("reset", icon("repeat", 19), "Start over")}</div>`;
      const reply = `<div class="userLine">${text}</div>`;
      let content;
      if (demoConn === "offline") content = `<div class="emptyView">${dashFace("unsure")}<h3>You’re offline.</h3><p>Saved posts and your pantry stay readable. Live research and grocery sync wait until you reconnect.</p></div>`;
      else if (demoConn === "error") content = `<div class="emptyView">${dashFace("error")}<h3>Couldn’t read that post.</h3><p>Nothing was changed or saved. Try again or pick another example.</p></div>`;
      else if (opts.detached) content = `<div class="emptyView">${dashFace("unsure")}<h3>No post attached.</h3><p>Attach the post again so Dash knows what you’re asking about.</p></div>`;
      else if (n === 1) content = `<div class="focusPost">${example === 1 ? scene(chosenArt) : miniFood(example === 0 ? 2 : 1)}<div>${author}<h3>${src}</h3></div></div>
   <div class="question"><label for="question">Your question</label><textarea id="question" maxlength="145">${text}</textarea>
   ${opts.unsure ? `<p role="alert">I can show this example with the suggested question.</p>${tool("restore", "Use suggested question")}` : "<small>Edit the sample question or send it as written.</small>"}</div>`;
      else if (n === 2) content = `${reply}<div class="thinking"><div>${orb()}${dashFace(key)}</div><h3>${["Rebuilding the bowl…", "Fitting your week…", "Checking your pantry…", "Comparing three posts…", "Checking the clock…"][example]}</h3><p>${["Pork out · Lime and rice stay", "30 minutes · Home equipment", "One serving · Skip duplicates", "Cook time · Price per serving", "10 minutes · Tonight only"][example]}</p><ol class="trace" aria-label="What Dash checked">${traceLines().map((t) => `<li>${icon("check", 14)}<span>${t}</span></li>`).join("")}</ol></div>`;
      else content = `${done ? `<div class="doneLine">${icon("check", 16)} ${dest} · ${summaryChange()}</div>` : reply}<div class="generated">${answer(done)}</div>`;
      const noMatches = example === 3 && researchMatches().length === 0;
      const controls = isFault ? primary("conn-0", demoConn === "offline" ? "Retry connection" : "Try again") : opts.detached ? primary("attach", "Re-attach " + src) : n === 1 ? primary("send", "Send to Dash " + icon("send", 18)) : n === 2 ? tool("cancel", "Cancel") : done ? tool("undo", icon("repeat", 18) + " Undo change", "", "undo") + primary("source", example === 4 ? "See Today" : "Back to post") : primary("commit", example === 2 ? "Add " + opts.picks.filter(Boolean).length + " items" : apply, example === 2 && !opts.picks.some(Boolean) || noMatches);
      body = `${status}${contextChip()}<div class="demoScroll">${content}</div><div class="demoControls">${controls}</div>`;
    }
    live.innerHTML = `<div class="moment moment${n}">${body}</div>`;
    if (refocus) {
      focusPoint(live);
      announce(`${msg}. ${done ? dest + " updated: " + summaryChange() : n === 3 ? "Review ready: " + summaryChange() : n === 2 ? "Dash is working on " + src : ""}`);
    }
    markActive(document.querySelector(".exampleList"), "ex-" + id);
    const receipt = document.querySelector("#receipt");
    const prev = receipts[example];
    const ruleLabel = setup.avoid.length ? " · Avoid " + setup.avoid.join(", ") : "";
    receipt.innerHTML = `<div class="stepProof" aria-hidden="true">${["Post", "Ask", "Work", "Review", "Save"].map((name, j) => `<span class="${j <= n ? "lit" : ""}">${name}</span>`).join("")}</div>
 ${subhead("DASH CAN SEE", opts.detached ? "Nothing attached." : src + " · " + author)}
 ${subhead("PRIVATE CONTEXT", opts.detached ? "Off" : ["No pork · One serving", "Beginner · 30 min · Dumbbells", "Pantry · 500 g rice", `Three saved posts · $${opts.budget} limit`, "6:30 PM · 10 min available"][example] + ruleLabel)}
 <div class="testAccess"><small>SAMPLE FOOD RULES</small><div class="ruleRow">${["Soy", "Fish", "Wheat"].map((r) => tool("rule-" + r, r, "Toggle avoid " + r, "", `aria-pressed="${setup.avoid.includes(r)}"`)).join("")}</div></div>
 <div class="testAccess"><small>CONNECTION PREVIEW</small>${choices(["Online", "Offline", "Error"], "conn", ["online", "offline", "error"].indexOf(demoConn))}</div>
 <div class="receiptBox"><small>${dest.toUpperCase()}</small><h3>${prev ? prev.label : n === 3 ? summaryChange() : "No changes yet"}</h3><p>${prev ? "Saved in this preview." : n === 3 ? "Waiting for your approval." : "Only you can confirm a change."}</p>${prev ? tool("undo", icon("repeat", 16) + " Undo change") : ""}</div>`;
    document.querySelector("[data-tool=walk]").innerHTML = icon(walk ? "pause" : "play", 17) + (walk ? " Stop walkthrough" : prev && !prev.preview ? " View saved change" : " Play walkthrough");
  }
  function stopWalk() {
    clearInterval(walk);
    walk = 0;
  }
  function demoAction(cmd) {
    const [key, arg] = cmd.split("-");
    if (key === "walk") {
      if (walk) {
        stopWalk();
        renderDemo(step === 2 ? 1 : step);
        return;
      }
      demoConn = "online";
      if (receipts[example]?.preview) delete receipts[example];
      if (receipts[example]) {
        renderDemo(4);
        return;
      }
      opts = defaults();
      enforceFoodRules();
      const ms = 1300;
      let k = 0;
      walk = setInterval(() => {
        ++k;
        if (k === 4) {
          stopWalk();
          receipts[example] = { ...structuredClone(opts), label: summaryChange(), preview: true };
        }
        renderDemo(k);
      }, ms);
      renderDemo(0);
      measure(document, ms * 4 + 320, "demo-" + example);
      return;
    }
    stopWalk();
    if (key === "ex") {
      demoConn = "online";
      setHash(arg);
      setDemo(arg);
      announce("Switched example to " + examples[example][1]);
      return;
    }
    if (key === "conn") {
      demoConn = ["online", "offline", "error"][arg];
      const targetStep = demoConn === "online" ? step || 0 : Math.max(1, step);
      renderDemo(targetStep, true);
      announce("Connection preview: " + demoConn);
      return;
    }
    if (key === "rule") {
      setup.avoid = setup.avoid.includes(arg) ? setup.avoid.filter((z) => z !== arg) : setup.avoid.concat(arg);
      saveSetup();
      enforceFoodRules();
      renderDemo(step);
      announce(setup.avoid.includes(arg) ? `Rule added: avoid ${arg}` : `Rule removed: ${arg} allowed`);
      document.querySelector('[data-tool="' + cmd + '"]')?.focus({ preventScroll: true });
      return;
    }
    if (key === "fishswap") {
      opts.fishSwap = !opts.fishSwap;
      announce(opts.fishSwap ? "Swapped salmon for safe alternative" : "Restored salmon");
    }
    if (key === "reset" && receipts[example]?.preview) delete receipts[example];
    if (key === "reset" || key === "source") {
      demoConn = "online";
      opts = structuredClone(receipts[example] || defaults());
      enforceFoodRules();
      renderDemo(0);
      announce("Returned to " + examples[example][2]);
      return;
    }
    if (key === "undo") {
      opts = structuredClone(receipts[example] || opts);
      delete receipts[example];
      renderDemo(3, true);
      announce("Change undone. Returned to review.");
      return;
    }
    if (key === "detach") {
      opts = defaults();
      opts.detached = true;
      renderDemo(step === 0 ? 0 : 1, true);
      announce("Context removed. Dash cannot see this post.");
      return;
    }
    if (key === "attach") {
      opts.detached = false;
      enforceFoodRules();
      renderDemo(step, true);
      announce("Re-attached " + examples[example][2]);
      return;
    }
    if (key === "ask") {
      renderDemo(receipts[example] ? 4 : 1, true);
      return;
    }
    if (key === "restore") {
      opts.unsure = false;
      opts.question = "";
      renderDemo(1, true);
      return;
    }
    if (key === "send") {
      opts.question = document.getElementById("question").value.trim();
      opts.unsure = ![/pork|swap|replace|bean|tofu|chicken/i, /program|workout|plan|routine|hill|look/i, /shop|grocer|list|add/i, /under|fast|time|cost|quick|least|\$/i, /min|quick|change|fast|dinner/i][example].test(opts.question);
      if (example === 0) opts.choice = /bean/i.test(opts.question) ? 2 : /tofu/i.test(opts.question) ? 1 : 0;
      if (example === 1) opts.days = Number(opts.question.match(/([234])\s*days?/i)?.[1] || 3);
      if (example === 2) opts.serves = Number(opts.question.match(/([124])\s*(people|portions|servings)/i)?.[1] || 1);
      if (example === 3) opts.budget = Number(opts.question.match(/\$(\d+(?:\.\d+)?)/)?.[1] || 8);
      if (example === 4) opts.choice = /bean|wrap|8 min/i.test(opts.question) ? 1 : 0;
      enforceFoodRules();
      if (opts.unsure) {
        renderDemo(1, true);
        return;
      }
      renderDemo(2, true);
      const pending = example;
      setTimeout(() => {
        if (step === 2 && example === pending && !walk && demoConn === "online") renderDemo(3, true);
      }, 1500);
      measure(document, 1350, "answer");
      return;
    }
    if (key === "cancel") {
      renderDemo(1, true);
      announce("Cancelled");
      return;
    }
    if (key === "budget") {
      opts.budget = [5, 8, 10][arg];
      opts.opened = -1;
      announce("Budget set to under $" + opts.budget);
    }
    if (key === "choice") {
      opts.choice = +arg;
      announce("Option updated: " + summaryChange());
    }
    if (key === "days") {
      opts.days = +arg + 2;
      announce(opts.days + " training days per week");
    }
    if (key === "pick") {
      opts.picks[arg] = !opts.picks[arg];
      announce(basketItems()[arg][0] + (opts.picks[arg] ? " checked" : " unchecked"));
    }
    if (key === "serves") {
      opts.serves = [1, 2, 4][arg];
      announce("Servings set to " + opts.serves);
    }
    if (key === "cite") {
      opts.opened = opts.opened === +arg ? -1 : +arg;
      announce(opts.opened === -1 ? "Closed source details" : "Opened source: " + recipes[+arg][0]);
    }
    if (key === "commit") {
      const saved = structuredClone(opts);
      saved.label = summaryChange();
      receipts[example] = saved;
      renderDemo(4, true);
      return;
    }
    const before = document.querySelector(".demoScroll")?.scrollTop || 0;
    renderDemo(step);
    const scroll = document.querySelector(".demoScroll");
    if (scroll) scroll.scrollTop = before;
    const focus = document.querySelector('[data-tool="' + cmd + '"]');
    focus?.focus({ preventScroll: true });
    if (key === "cite") focus?.nextElementSibling?.scrollIntoView({ block: "nearest" });
  }
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && document.activeElement?.id === "question") {
      e.preventDefault();
      demoAction("send");
    }
  });
  document.querySelector("main").innerHTML = studioPage();
  const suffix = handles.includes(location.search.slice(1)) ? location.search : "";
  document.querySelectorAll("[data-guide]").forEach((a) => a.search = suffix);
  let cycle = 0;
  function stopCycle() {
    clearInterval(cycle);
    cycle = 0;
    const button = document.querySelector("[data-tool=cycle]");
    if (button) button.innerHTML = icon("play", 17) + " Play all states";
  }
  function changeAgent(cmd, el) {
    if (cmd === "cycle") {
      if (cycle) {
        stopCycle();
        announce("Paused state sequence");
        return;
      }
      let i = 0;
      drawAgent("idle");
      announce("Playing all nine Dash states");
      document.querySelector("[data-tool=cycle]").innerHTML = icon("pause", 17) + " Pause";
      cycle = setInterval(() => {
        drawAgent(modes[++i][0]);
        if (i === 8) stopCycle();
      }, 1e3);
      measure(document, 8560, "cycle");
    } else {
      stopCycle();
      const focusTarget = el?.classList.contains("stepPrev") ? "prev" : el?.classList.contains("stepNext") ? "next" : el?.closest(".agentTask") ? "heading" : null;
      drawAgent(cmd.slice(5), true, focusTarget);
    }
  }
  function launch() {
    const route = location.hash.substring(1);
    if (page === "agent") drawAgent("idle");
    if (page === "demos") setDemo(route);
    if (page === "onboarding") drawSetup(Number(route) || 0);
    if (page === "logos") {
      document.querySelectorAll(".markTile").forEach((tile) => runMark(tile));
    }
    if (["demos", "onboarding", "agent"].includes(page)) {
      const expr = location.search.slice(1);
      if (handles.includes(expr)) changeColor(expr);
    }
  }
  function changeColor(d) {
    const app = document.querySelector(".studio");
    app.classList.remove(...handles);
    app.classList.add(d);
    chosenArt = d;
    markActive(document.querySelector(".palette"), "color-" + d);
    if (page === "onboarding") drawSetup(screenNo);
    else if (page === "agent") drawAgent(currentAgentMode);
    else if (page === "demos") renderDemo(step);
    announce("Expression switched to " + brand[d].title);
  }
  document.addEventListener("click", (e) => {
    const action = e.target.closest("[data-tool]"), mark = e.target.closest("[data-logo]");
    if (mark) {
      const tile = mark.closest(".markTile");
      runMark(tile, mark.dataset.logo);
      announce(`${tile.querySelector("h3")?.textContent || "Logo"} ${mark.dataset.logo === "launch" ? "launch" : "reaction"} played`);
      return;
    }
    if (!action) {
      const btn2 = e.target.closest("[data-act]");
      if (btn2 && document.querySelector(".kitMeter")) {
        const m = document.querySelector(".kitMeter");
        m.classList.add("show");
        clearTimeout(m.hide);
        m.hide = setTimeout(() => m.classList.remove("show"), 4700);
        measure(m, btn2.dataset.act === "streak" ? 1830 : btn2.dataset.act === "play" ? 2200 : 840, btn2.dataset.act);
      }
      return;
    }
    const cmd = action.dataset.tool;
    if (cmd.startsWith("color-")) changeColor(cmd.slice(-1));
    else if (page === "agent") return changeAgent(cmd, action);
    else if (page === "onboarding") setupAction(cmd);
    else if (page === "demos") {
      demoAction(cmd);
      if (cmd === "walk" || cmd === "send") return;
    }
    measure(document, 420, cmd);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    if (cycle) stopCycle();
    if (walk) {
      stopWalk();
      renderDemo(step);
    }
  });
  window.addEventListener("hashchange", () => {
    if (page === "demos" && location.hash.slice(1) !== examples[example][0]) setDemo(location.hash.slice(1));
    if (page === "onboarding") drawSetup(Number(location.hash.slice(1)) || 0);
  });
  launch();
})();
