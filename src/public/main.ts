import { validateContactEmail } from '../shared/emailValidation';

interface PortfolioPayload {
  configured: boolean;
  error?: string;
  profile: {
    name: string;
    title: string;
    location: string;
    projectsCompleted: number;
    availabilityStatus: string;
  } | null;
  intro: string;
  experience: Array<{
    id: string;
    company: string;
    role: string;
    from: string;
    to: string | null;
    roles: string[];
    skills: string[];
  }>;
  workProjects?: Array<{
    id: string;
    experienceId: string | null;
    role: string;
    company: string;
    name: string;
    version: string;
    status: string;
    overview?: Array<{ group?: string; key: string; value: string }>;
    points: string[];
  }>;
  education: Array<{
    id: string;
    level: string;
    institute: string;
    yop: string;
    marks: string;
  }>;
  certs: Array<{
    id: string;
    name: string;
    issuer: string;
    from: string;
    to: string | null;
    url: string;
  }>;
  skills: Record<string, string[]>;
  achievements: Array<{
    id: string;
    title: string;
    completions?: string;
    desc: string;
    img: string;
    url: string;
  }>;
  projects: Array<{
    id: string;
    title: string;
    desc: string;
    img: string;
    statusLabel?: string;
    tech: string[];
    urls: Array<{ label: string; url: string }>;
  }>;
  contact: {
    email: string;
    phone: string;
    location: string;
    whatsappUrl: string;
    instagramUrl: string;
  };
  socialLinks: Array<{
    id: string;
    platform: string;
    label: string;
    url: string;
  }>;
  resumeConfig: {
    filename_prefix?: string;
    header_note?: string;
    ats_footer?: string;
    include_sections?: Record<string, boolean>;
  } | null;
  websiteConfig: {
    site_title?: string;
    site_description?: string;
    brand_prompt_text?: string;
    hero_status_label?: string;
    contact_subtitle?: string;
    footer_text?: string;
    default_theme?: 'dark' | 'light';
  } | null;
}

const $ = <T extends Element = HTMLElement>(s: string): T | null => document.querySelector<T>(s);
const E = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] || c));

const safeHref = (raw: string | undefined | null): string => {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (trimmed.startsWith('mailto:') || trimmed.startsWith('tel:')) return trimmed;
  try {
    const u = new URL(trimmed);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
};

const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const idx = (d: string) => {
  const parts = d.split('-').map(Number);
  return parts[0] * 12 + (parts[1] || 1) - 1;
};
const nowIdx = () => {
  const n = new Date();
  return n.getFullYear() * 12 + n.getMonth();
};
const fmt = (d: string | null | undefined) =>
  d ? (d.includes('-') ? MN[+d.split('-')[1] - 1] + ' ' : '') + d.split('-')[0] : 'Present';
const fe = (d: string | null | undefined) => (d ? fmt(d) : 'No expiry');

function totalMonths(experience: PortfolioPayload['experience']): number {
  const r = experience
    .map((e) => [idx(e.from), e.to ? idx(e.to) : nowIdx()] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  let t = 0;
  let cs: number | null = null;
  let ce: number | null = null;
  r.forEach(([s, e]) => {
    if (cs === null) {
      cs = s;
      ce = e;
    } else if (s <= ce!) {
      ce = Math.max(ce!, e);
    } else {
      t += ce! - cs + 1;
      cs = s;
      ce = e;
    }
  });
  if (cs !== null) t += ce! - cs + 1;
  return t;
}

const yrs = (exp: PortfolioPayload['experience']) => Math.round((totalMonths(exp) / 12) * 10) / 10;
const dur = (e: { from: string; to: string | null }) => {
  const m = Math.max(1, (e.to ? idx(e.to) : nowIdx()) - idx(e.from) + 1);
  return `${Math.floor(m / 12)} yr ${m % 12} mo`;
};
const certOk = (c: { to: string | null }) => !c.to || idx(c.to) >= nowIdx();

const W = (cmd: string, body: string) =>
  `<div class="win card rv"><div class="wb"><i></i><i></i><i></i><b>${E(cmd)}</b></div><div class="wc">${body}</div></div>`;
const cx = (c: string) => `style="--c:${c}"`;
const lk = (u: string | null | undefined, t: string) => {
  const href = safeHref(u);
  return href ? `<a href="${E(href)}" target="_blank" rel="noopener noreferrer">${E(t)}</a>` : '<span class="mu">-</span>';
};

let activePortfolio: PortfolioPayload | null = null;

function renderEmptyWindow(cmd: string, message: string) {
  return W(cmd, `<div class="mu" style="padding:12px 0">${E(message)}</div>`);
}

function renderPortfolio(D: PortfolioPayload) {
  activePortfolio = D;
  const siteCfg = D.websiteConfig;

  if (siteCfg?.site_title) {
    document.title = siteCfg.site_title;
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', siteCfg.site_title);
  }
  if (siteCfg?.site_description) {
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', siteCfg.site_description);
  }

  const brandEl = $('nav b');
  if (brandEl && siteCfg?.brand_prompt_text) {
    brandEl.textContent = siteCfg.brand_prompt_text;
  }
  const heroSt = $('#hero .st');
  if (heroSt && siteCfg?.hero_status_label) {
    heroSt.textContent = siteCfg.hero_status_label;
  }
  const contactSub = $('#contact .sub');
  if (contactSub && siteCfg?.contact_subtitle) {
    contactSub.textContent = siteCfg.contact_subtitle;
  }
  const footerEl = $('footer');
  if (footerEl && siteCfg?.footer_text) {
    footerEl.textContent = siteCfg.footer_text;
  }

  const hName = $('#hName');
  const hTitle = $('#hTitle');
  if (!D.profile) {
    if (hName) hName.textContent = 'Portfolio Control Plane';
    if (hTitle) hTitle.textContent = 'No published profile found in Supabase yet. Visit /AdminLogin to publish content.';
  } else {
    if (hName) hName.textContent = D.profile.name;
    if (hTitle) hTitle.textContent = D.profile.title;
  }

  const slug = (D.profile?.name || 'engineer').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const totalYrs = yrs(D.experience);
  const okc = D.certs.filter(certOk).length;
  const projectsCount = D.profile?.projectsCompleted ?? D.projects.length;
  const locationText = D.profile?.location || D.contact?.location || 'Not specified';

  // Hero terminal readout
  (() => {
    const cmd = `kubectl describe engineer ${slug}`;
    const out = $('#tout');
    const c = $('#tcmd');
    if (!out || !c) return;
    out.innerHTML = '';
    c.textContent = '';
    const fast = matchMedia('(prefers-reduced-motion:reduce)').matches;
    const rows: Array<[string, string]> = D.profile
      ? [
          ['Name', D.profile.name],
          ['Role', D.profile.title],
          ['Experience', `${totalYrs} years`],
          ['Projects', `${projectsCount}+ delivered`],
          ['Certifications', `${okc} valid`],
          ['Location', locationText],
          ['Conditions', D.profile.availabilityStatus || 'Ready=True  OpenToWork=True'],
        ]
      : [
          ['Status', 'Awaiting published portfolio records'],
          ['Source', 'Supabase PostgreSQL (Single Source of Truth)'],
          ['Admin CMS', '/AdminLogin'],
        ];
    let i = 0;
    const ty = () => {
      c.textContent = '$ ' + cmd.slice(0, ++i);
      if (i < cmd.length) {
        setTimeout(ty, fast ? 0 : 28);
      } else {
        rows.forEach(([k, v], j) =>
          setTimeout(
            () => out.insertAdjacentHTML('beforeend', `<div class="kv"><span class="k">${E(k)}:</span><span>${E(v)}</span></div>`),
            fast ? 0 : j * 140
          )
        );
        setTimeout(
          () => out.insertAdjacentHTML('beforeend', '<div class="s" style="margin-top:8px">$ <span class="cur"></span></div>'),
          fast ? 0 : rows.length * 140 + 100
        );
      }
    };
    ty();
  })();

  // About section
  const aboutEl = $('#about');
  if (aboutEl) {
    const summaryText = D.intro || 'No professional summary published yet.';
    aboutEl.innerHTML =
      `<h2 class="rv">About me<code>kubectl describe</code></h2><p class="sub rv">Live metrics queried from Supabase PostgreSQL.</p><div class="grid">` +
      W(
        `kubectl describe engineer ${slug}`,
        `<div class="kv"><span class="k">Name:</span><span>${E(D.profile?.name || '—')}</span></div>` +
          `<div class="kv"><span class="k">Role:</span><span>${E(D.profile?.title || '—')}</span></div>` +
          `<div class="kv"><span class="k">Location:</span><span>${E(locationText)}</span></div>` +
          `<div class="kv"><span class="k">Summary:</span><span id="sumBox" class="sg"><span class="sg1">${E(summaryText)}</span><span class="sg2"><span id="sumT"></span><span class="cur" id="sumC"></span></span></span></div>`
      ) +
      W(
        'kubectl top engineer',
        `<div class="kv"><span class="mu">EXPERIENCE</span><div><span class="o"><span id="mYears">0</span> yrs</span><div class="bar"><span data-w="${Math.min(100, (totalYrs / 15) * 100)}"></span></div></div></div>` +
          `<div class="kv"><span class="mu">PROJECTS</span><div><span class="o"><span id="mProj">0</span>+ delivered</span><div class="bar"><span data-w="${Math.min(100, projectsCount * 2)}"></span></div></div></div>` +
          `<div class="kv"><span class="mu">CERTS VALID</span><div><span class="o">${okc}/${D.certs.length}</span><div class="bar"><span data-w="${D.certs.length ? (okc / D.certs.length) * 100 : 0}"></span></div></div></div>`
      ) +
      `</div>`;
  }

  // Experience
  const expEl = $('#expList');
  if (expEl) {
    if (D.experience.length === 0) {
      expEl.innerHTML = renderEmptyWindow('kubectl rollout history deployment/career -n work-experience', 'No work experience entries published yet.');
    } else {
      const exs = [...D.experience].sort((a, b) => idx(b.from) - idx(a.from));
      const EC = '.4fr 2.6fr 1.2fr .9fr .9fr 1fr .9fr';
      expEl.innerHTML = W(
        'kubectl rollout history deployment/career -n work-experience',
        `<div class="tr h" ${cx(EC)}><span>REV</span><span>ROLE</span><span>COMPANY</span><span>FROM</span><span>TO</span><span>DURATION</span><span>STATUS</span></div>` +
          exs
            .map(
              (e, i) =>
                `<details class="tr"><summary ${cx(EC)}><span class="mu">${exs.length - i}</span><span class="k">${E(e.role)}</span><span>${E(e.company)}</span><span>${E(fmt(e.from))}</span><span>${E(fmt(e.to))}</span><span>${E(dur(e))}</span><span class="${e.to ? 'mu' : 's'}">${e.to ? 'Completed' : 'Active'}</span></summary><div class="dd"><div class="dl">Responsibilities</div><ul>${e.roles.map((r) => `<li>${E(r)}</li>`).join('')}</ul><div class="dl">Tech stack</div><div class="sk">${e.skills.map((s) => `<span class="pill">${E(s)}</span>`).join('')}</div></div></details>`
            )
            .join('') +
          `<div class="mu" style="padding-top:10px"># hover, scroll, or click a revision to expand responsibilities · total ${totalYrs} years</div>`
      );
    }
  }

  // Work Experience Project Pods
  const expPodEl = $('#expPodList');
  if (expPodEl) {
    const workProjects = D.workProjects || [];
    if (workProjects.length === 0) {
      expPodEl.innerHTML = renderEmptyWindow(
        'kubectl get pods -l app=projects -n work-experience',
        'No work experience project pods published yet.'
      );
    } else {
      const maxPod = Math.min(34, Math.max(8, ...workProjects.map((p) => p.name.length)));
      const maxRole = Math.min(38, Math.max(6, ...workProjects.map((p) => (p.role || '-').length)));
      const maxVer = Math.min(32, Math.max(8, ...workProjects.map((p) => (p.version || '-').length)));
      const maxStat = Math.min(16, Math.max(9, ...workProjects.map((p) => (p.status || 'Running').length + 3)));
      const PC = `clamp(8ch, ${maxPod + 3}ch, 300px) ${maxRole}fr ${maxVer}fr ${maxStat}fr`;
      expPodEl.innerHTML = W(
        'kubectl get pods -l app=projects -n work-experience',
        `<div class="tr h" ${cx(PC)}><span>POD</span><span>ROLE</span><span>VERSION</span><span>STATUS</span></div>` +
          workProjects
            .map((p) => {
              const isRunning = /running|active/i.test(p.status);
              const podSlug =
                p.name
                  .trim()
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '-')
                  .replace(/^-+|-+$/g, '') || 'project-pod';
              const formatKey = (key: string) => `${key.trim().replace(/:+$/, '')}:`;
              const customOverview = Array.isArray(p.overview)
                ? p.overview.filter((item) => item && item.key && item.value)
                : [];
              const topMetaHtml = [
                { key: 'Name', value: podSlug, cls: '' },
                { key: 'Namespace', value: 'work-experience', cls: '' },
                { key: 'Status', value: p.status || 'Running', cls: isRunning ? ' s' : '' },
              ]
                .map(
                  (row) =>
                    `<div class="pod-kv"><span class="pod-k">${E(formatKey(row.key))}</span><span class="pod-v${
                      row.cls
                    }">${E(row.value)}</span></div>`
                )
                .join('');
              const groupedOverview: Array<{ name: string; rows: Array<{ key: string; value: string }> }> = [];
              const groupMap = new Map<string, Array<{ key: string; value: string }>>();
              const sourceRows = customOverview.length
                ? customOverview
                : [
                    ...(p.role ? [{ group: 'Overview', key: 'Role', value: p.role }] : []),
                    ...(p.version ? [{ group: 'Overview', key: 'Versions', value: p.version }] : []),
                  ];
              for (const row of sourceRows) {
                const groupName = (row.group || 'Overview').trim().replace(/:+$/, '') || 'Overview';
                let bucket = groupMap.get(groupName);
                if (!bucket) {
                  bucket = [];
                  groupMap.set(groupName, bucket);
                  groupedOverview.push({ name: groupName, rows: bucket });
                }
                bucket.push({ key: row.key, value: row.value });
              }
              const overviewHtml = groupedOverview
                .map(
                  (grp) =>
                    `<div class="pod-sec"><div class="pod-sec-h">${E(formatKey(grp.name))}</div><div class="pod-indent">${grp.rows
                      .map(
                        (row) =>
                          `<div class="pod-kv"><span class="pod-k">${E(
                            formatKey(row.key)
                          )}</span><span class="pod-v">${E(row.value)}</span></div>`
                      )
                      .join('')}</div></div>`
                )
                .join('');
              const eventsHtml = p.points.length
                ? `<div class="pod-sec"><div class="pod-sec-h">Events:</div><div class="pod-ev-tbl"><div class="pod-ev-r h"><span>Type</span><span>Message</span></div><div class="pod-ev-r d"><span>----</span><span>-------</span></div>${p.points
                    .map(
                      (pt) =>
                        `<div class="pod-ev-r"><span class="s">Normal</span><span class="pod-ev-m">${E(
                          pt
                        )}</span></div>`
                    )
                    .join('')}</div></div>`
                : '<div class="pod-sec"><div class="pod-sec-h">Events:</div><div class="pod-indent mu">&lt;none&gt;</div></div>';
              return `<details class="tr"><summary ${cx(PC)}><span class="k">${E(p.name)}</span><span>${E(
                p.role || '-'
              )}</span><span class="o">${E(p.version || '-')}</span><span class="${isRunning ? 's' : 'mu'}">${E(
                p.status || 'Running'
              )}</span></summary><div class="dd"><div class="pod-desc"><div class="pod-cmd">kubectl describe pod ${E(
                podSlug
              )} -n work-experience</div>${topMetaHtml}${overviewHtml}${eventsHtml}</div></div></details>`;
            })
            .join('') +
          `<div class="mu" style="padding-top:10px"># hover, scroll, or click a pod to inspect overview &amp; events · ${workProjects.length} pod${workProjects.length === 1 ? '' : 's'}</div>`
      );
    }
  }

  // Education
  const eduEl = $('#eduList');
  if (eduEl) {
    eduEl.className = '';
    if (D.education.length === 0) {
      eduEl.innerHTML = renderEmptyWindow('cat education.yaml', 'No education records published yet.');
    } else {
      const eduCmd = 'cat education.yaml';
      eduEl.innerHTML = W(
        eduCmd,
        `<div class="term-blk"><div class="mu">apiVersion: v1<br>kind: ConfigMap</div><div class="k">data:</div></div>` +
          D.education
            .map(
              (e) =>
                `<div class="term-blk" style="margin-left:14px;padding:4px 0"><div><span class="o">- </span><span class="k">level:</span> <span class="s">"${E(e.level)}"</span></div><div style="margin-left:16px"><span class="k">institute:</span> <span class="s">"${E(e.institute)}"</span><br><span class="k">yearOfPassing:</span> <span class="o">${E(e.yop)}</span><br><span class="k">marks:</span> <span class="s">"${E(e.marks)}"</span></div></div>`
            )
            .join('')
      );
      animateTerminalOnScroll(eduEl, eduCmd, 180);
    }
  }

  // Certifications
  const certEl = $('#certList');
  if (certEl) {
    certEl.className = '';
    if (D.certs.length === 0) {
      certEl.innerHTML = renderEmptyWindow('kubectl get secrets --type=certification', 'No certifications published yet.');
    } else {
      const certCmd = 'kubectl get secrets --type=certification';
      const CC = '2.2fr 1.3fr .9fr .9fr .8fr .7fr';
      certEl.innerHTML = W(
        certCmd,
        `<div class="tr h term-blk" ${cx(CC)}><span>NAME</span><span>ISSUER</span><span>VALID-FROM</span><span>EXPIRES</span><span>STATUS</span><span>URL</span></div>` +
          D.certs
            .map(
              (c) =>
                `<div class="tr term-blk" ${cx(CC)}><span class="k">${E(c.name)}</span><span>${E(c.issuer)}</span><span>${E(fmt(c.from))}</span><span>${E(fe(c.to))}</span><span class="${certOk(c) ? 's' : 'bd'}">${certOk(c) ? 'Valid' : 'Expired'}</span>${lk(c.url, 'verify')}</div>`
            )
            .join('')
      );
      animateTerminalOnScroll(certEl, certCmd, 140);
    }
  }

  // Skills
  const skillEl = $('#skillList');
  const ico = ['🚀', '☁️', '📈', '🛡️', '⚙️'];
  if (skillEl) {
    const entries = Object.entries(D.skills);
    if (entries.length === 0) {
      skillEl.className = '';
      skillEl.innerHTML = renderEmptyWindow('docker ps --services', 'No skill categories published yet.');
    } else {
      skillEl.className = 'grid';
      skillEl.innerHTML = entries
        .map(
          ([g, s], i) =>
            `<div class="card tilt rv"><h3>${ico[i % 5]} ${E(g)}</h3><div class="mono ps" style="margin-top:10px"><div class="psh"><span>CONTAINER</span><span>IMAGE</span><span>STATUS</span></div>${s
              .map(
                (x) =>
                  `<div><span>${(Math.abs([...x].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)) >>> 0)
                    .toString(16)
                    .padStart(8, '0')}</span><span>${E(
                    x.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-|-$/g, '')
                  )}:latest</span><span class="st">Running</span></div>`
              )
              .join('')}</div></div>`
        )
        .join('');
    }
  }

  // Achievements
  const achEl = $('#achList');
  if (achEl) {
    achEl.className = '';
    if (D.achievements.length === 0) {
      achEl.innerHTML = renderEmptyWindow('kubectl get jobs --field-selector=status=Complete', 'No achievements published yet.');
    } else {
      const achCmd = 'kubectl get jobs --field-selector=status=Complete';
      const AC = '1.5fr .8fr 3fr .8fr';
      achEl.innerHTML = W(
        achCmd,
        `<div class="tr h term-blk" ${cx(AC)}><span>NAME</span><span>COMPLETIONS</span><span>DESCRIPTION</span><span>PROOF</span></div>` +
          D.achievements
            .map((a) => {
              const imgHref = safeHref(a.img);
              const proofEl = imgHref
                ? `<a href="${E(imgHref)}" target="_blank" rel="noopener noreferrer"><img class="mi" src="${E(imgHref)}" alt=""></a>`
                : lk(a.url, 'open');
              return `<div class="tr term-blk" ${cx(AC)}><span class="k">${E(a.title)}</span><span class="s">${E(a.completions || '1/1')}</span><span class="mu">${E(a.desc)}</span><span>${proofEl}</span></div>`;
            })
            .join('')
      );
      animateTerminalOnScroll(achEl, achCmd, 160);
    }
  }

  // Projects
  const projEl = $('#projList');
  if (projEl) {
    if (D.projects.length === 0) {
      projEl.innerHTML = renderEmptyWindow('kubectl get pods -l app=portfolio-projects', 'No projects published yet.');
    } else {
      projEl.innerHTML = D.projects
        .map((p) => {
          const imgHref = safeHref(p.img);
          return W(
            `kubectl describe pod ${p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}`,
            `<div style="font:700 19px Sora,sans-serif;color:var(--tx);padding:4px 0 6px">${E(p.title)}</div>` +
              `<div class="kv"><span class="k">Status:</span><span class="s">${E(p.statusLabel || 'Running')}</span></div>` +
              `<div class="kv"><span class="k">Description:</span><span class="mu" style="font-family:'Space Grotesk',sans-serif;font-size:14px">${E(p.desc)}</span></div>` +
              (imgHref ? `<div class="kv"><span class="k">Preview:</span><img class="mi" style="height:90px" src="${E(imgHref)}" alt="${E(p.title)}"></div>` : '') +
              `<div class="kv"><span class="k">Stack:</span><span>${(p.tech || []).map((t) => `<span class="pill">${E(t)}</span>`).join('')}</span></div>` +
              (p.urls.length ? `<div class="kv"><span class="k">Endpoints:</span><span>${p.urls.map((u) => lk(u.url, u.label)).join('<br>')}</span></div>` : '')
          );
        })
        .join('');
    }
    bindProjectsMasonry(projEl);
  }

  // Contact & Social Links
  const contactEl = $('#contactList');
  if (contactEl) {
    contactEl.className = '';
    const C = D.contact;
    const rows: Array<[string, string]> = [];
    if (C.email) rows.push(['email', lk(`mailto:${C.email}`, C.email)]);
    if (C.phone) rows.push(['phone', lk(`tel:${C.phone.replace(/\s/g, '')}`, C.phone)]);
    for (const s of D.socialLinks) {
      rows.push([s.platform.toLowerCase(), lk(s.url, s.label)]);
    }
    if (C.location) rows.push(['location', `<span>${E(C.location)}</span>`]);

    if (rows.length === 0) {
      contactEl.innerHTML = renderEmptyWindow('kubectl get ingress contact', 'No contact records published yet.');
    } else {
      contactEl.innerHTML = W(
        'kubectl get ingress contact',
        `<div class="tr h" ${cx('1fr 3fr')}><span>HOST</span><span>ADDRESS</span></div>` +
          rows.map(([k, v]) => `<div class="tr" ${cx('1fr 3fr')}><span class="k">${E(k)}</span>${v}</div>`).join('')
      );
    }
  }
  renderContactForm();

  bindMotionAndLabels(D.intro || '', totalYrs, projectsCount);
}

function renderContactForm() {
  const formWrap = $('#contactForm');
  if (!formWrap) return;

  formWrap.innerHTML = W(
    'kubectl apply -f message.yaml',
    `<div class="cf-head">${E('Send a message')}</div>` +
      `<form id="contactMessageForm" class="cf" novalidate>` +
      `<div class="hp" aria-hidden="true">` +
      `<label for="cmWebsite">Website</label>` +
      `<input id="cmWebsite" name="website" type="text" tabindex="-1" autocomplete="off">` +
      `</div>` +
      `<div class="cf-field">` +
      `<label for="cmName">Name</label>` +
      `<input id="cmName" name="name" type="text" required minlength="2" maxlength="80" autocomplete="name" placeholder="Your name" aria-describedby="cmErrName">` +
      `<div class="cf-err" id="cmErrName" aria-live="polite"></div>` +
      `</div>` +
      `<div class="cf-field">` +
      `<label for="cmEmail">Email</label>` +
      `<input id="cmEmail" name="email" type="email" required maxlength="254" autocomplete="email" placeholder="name@company.com" aria-describedby="cmErrEmail">` +
      `<div class="cf-err" id="cmErrEmail" aria-live="polite"></div>` +
      `</div>` +
      `<div class="cf-field">` +
      `<div class="cf-lblrow"><label for="cmMessage">Message</label><span id="cmCount" class="cf-cnt">0/2000</span></div>` +
      `<textarea id="cmMessage" name="message" required minlength="10" maxlength="2000" placeholder="Write your message (10-2000 characters)..." aria-describedby="cmErrMessage"></textarea>` +
      `<div class="cf-err" id="cmErrMessage" aria-live="polite"></div>` +
      `</div>` +
      `<button type="submit" id="cmSubmit" class="btn">Send message</button>` +
      `<div id="cmStatus" class="cf-status" role="status" aria-live="polite"></div>` +
      `</form>`
  );

  bindContactForm();
  bindExperienceAutoExpand();
  bindKubectlTypingAnimations();
}

function bindContactForm() {
  const form = $<HTMLFormElement>('#contactMessageForm');
  const nameInput = $<HTMLInputElement>('#cmName');
  const emailInput = $<HTMLInputElement>('#cmEmail');
  const msgInput = $<HTMLTextAreaElement>('#cmMessage');
  const hpInput = $<HTMLInputElement>('#cmWebsite');
  const countEl = $('#cmCount');
  const submitBtn = $<HTMLButtonElement>('#cmSubmit');
  const statusEl = $('#cmStatus');
  const errName = $('#cmErrName');
  const errEmail = $('#cmErrEmail');
  const errMsg = $('#cmErrMessage');

  if (!form || !nameInput || !emailInput || !msgInput || !submitBtn || !statusEl || !errName || !errEmail || !errMsg) {
    return;
  }

  let isSubmitting = false;
  let cooldownUntil = 0;
  let cooldownTimer: number | undefined;

  const setFieldError = (input: HTMLInputElement | HTMLTextAreaElement, errEl: HTMLElement, message: string) => {
    errEl.textContent = message;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  };

  const updateCount = () => {
    if (countEl) countEl.textContent = `${msgInput.value.length}/2000`;
  };

  const validate = () => {
    const name = nameInput.value.trim();
    const email = emailInput.value.trim();
    const message = msgInput.value.trim();
    let ok = true;

    if (!name) {
      setFieldError(nameInput, errName, 'Name is required.');
      ok = false;
    } else if (name.length < 2) {
      setFieldError(nameInput, errName, 'Name must be at least 2 characters.');
      ok = false;
    } else if (name.length > 80) {
      setFieldError(nameInput, errName, 'Name must be 80 characters or fewer.');
      ok = false;
    } else {
      setFieldError(nameInput, errName, '');
    }

    const emailCheck = validateContactEmail(email);
    if (!emailCheck.valid) {
      setFieldError(emailInput, errEmail, emailCheck.error || 'Please enter a valid email address.');
      ok = false;
    } else {
      setFieldError(emailInput, errEmail, '');
    }

    if (!message) {
      setFieldError(msgInput, errMsg, 'Message is required.');
      ok = false;
    } else if (message.length < 10) {
      setFieldError(msgInput, errMsg, 'Message must be at least 10 characters.');
      ok = false;
    } else if (message.length > 2000) {
      setFieldError(msgInput, errMsg, 'Message must be 2000 characters or fewer.');
      ok = false;
    } else {
      setFieldError(msgInput, errMsg, '');
    }

    return ok;
  };

  nameInput.addEventListener('input', () => setFieldError(nameInput, errName, ''));
  emailInput.addEventListener('input', () => setFieldError(emailInput, errEmail, ''));
  emailInput.addEventListener('blur', () => {
    if (!emailInput.value.trim()) return;
    const emailCheck = validateContactEmail(emailInput.value);
    if (!emailCheck.valid) {
      setFieldError(emailInput, errEmail, emailCheck.error || 'Please enter a valid email address.');
    }
  });
  msgInput.addEventListener('input', () => {
    setFieldError(msgInput, errMsg, '');
    updateCount();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmitting || Date.now() < cooldownUntil) return;

    statusEl.className = 'cf-status';
    statusEl.textContent = '';

    if (!validate()) {
      form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }

    isSubmitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending...';

    let succeeded = false;
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: nameInput.value.trim(),
          email: emailInput.value.trim(),
          message: msgInput.value.trim(),
          website: hpInput?.value || '',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };

      if (!res.ok || !data.ok) {
        statusEl.className = 'cf-status bad';
        statusEl.textContent = data.error || 'error: failed to send, please try again or email me directly.';
        return;
      }

      succeeded = true;
      form.reset();
      updateCount();
      setFieldError(nameInput, errName, '');
      setFieldError(emailInput, errEmail, '');
      setFieldError(msgInput, errMsg, '');
      statusEl.className = 'cf-status ok';
      statusEl.textContent = "message/created ✔ Thanks, I'll get back to you soon.";

      cooldownUntil = Date.now() + 30_000;
      clearTimeout(cooldownTimer);
      cooldownTimer = window.setTimeout(() => {
        cooldownUntil = 0;
        submitBtn.disabled = false;
      }, 30_000);
    } catch {
      statusEl.className = 'cf-status bad';
      statusEl.textContent = 'error: failed to send, please try again or email me directly.';
    } finally {
      isSubmitting = false;
      submitBtn.textContent = 'Send message';
      if (!succeeded) {
        submitBtn.disabled = false;
      }
    }
  });
}

const activeTypeTimers = new WeakMap<HTMLElement, number>();

function typeCommandText(el: HTMLElement, cmd: string) {
  const prevTimer = activeTypeTimers.get(el);
  if (prevTimer) {
    clearTimeout(prevTimer);
    activeTypeTimers.delete(el);
  }
  el.setAttribute('aria-label', cmd);
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) {
    el.textContent = cmd;
    return;
  }
  el.textContent = '';
  const charDelay = Math.max(14, Math.min(28, Math.round(520 / Math.max(1, cmd.length))));
  let i = 0;
  const tick = () => {
    el.textContent = cmd.slice(0, ++i);
    if (i < cmd.length) {
      const tid = window.setTimeout(tick, charDelay);
      activeTypeTimers.set(el, tid);
    } else {
      activeTypeTimers.delete(el);
    }
  };
  tick();
}

let cleanupKubectlTyping: (() => void) | null = null;

function bindKubectlTypingAnimations() {
  cleanupKubectlTyping?.();
  cleanupKubectlTyping = null;

  const fast = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const candidates = [
    ...document.querySelectorAll<HTMLElement>('.wb b, h2 code'),
  ].filter((el) => {
    if (el.dataset.ktyped) return false;
    const text = (el.textContent || '').trim();
    return /^kubectl\b/.test(text);
  });

  const cleanups: Array<() => void> = [];

  if (candidates.length) {
    const observer = new IntersectionObserver(
      (entries, obs) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target as HTMLElement;
          obs.unobserve(el);
          const cmd = el.dataset.kcmd || (el.textContent || '').trim();
          if (cmd) typeCommandText(el, cmd);
        }
      },
      { threshold: 0.15 }
    );

    for (const el of candidates) {
      const cmd = (el.textContent || '').trim();
      el.dataset.ktyped = '1';
      el.dataset.kcmd = cmd;
      el.setAttribute('aria-label', cmd);
      if (fast) continue;
      el.textContent = '';
      observer.observe(el);
    }

    cleanups.push(() => observer.disconnect());
  }

  // Expandable describe-pod headers inside Work Experience Project Pods
  const podDetails = [...document.querySelectorAll<HTMLDetailsElement>('#expPodList details.tr')];
  for (const details of podDetails) {
    const podCmdEl = details.querySelector<HTMLElement>('.pod-cmd');
    if (!podCmdEl || podCmdEl.dataset.ktyped) continue;
    const cmd = (podCmdEl.textContent || '').trim();
    if (!/^kubectl\b/.test(cmd)) continue;
    podCmdEl.dataset.ktyped = '1';
    podCmdEl.dataset.kcmd = cmd;
    podCmdEl.setAttribute('aria-label', cmd);
    if (!fast) podCmdEl.style.minHeight = '1.5em';

    const onToggle = () => {
      if (details.open) {
        typeCommandText(podCmdEl, cmd);
      } else {
        const t = activeTypeTimers.get(podCmdEl);
        if (t) {
          clearTimeout(t);
          activeTypeTimers.delete(podCmdEl);
        }
      }
    };
    details.addEventListener('toggle', onToggle);
    if (details.open) onToggle();
    cleanups.push(() => details.removeEventListener('toggle', onToggle));
  }

  cleanupKubectlTyping = () => {
    cleanups.forEach((fn) => fn());
  };
}

function animateTerminalOnScroll(container: HTMLElement, cmd: string, staggerMs: number) {
  const cmdEl = container.querySelector<HTMLElement>('.wb b');
  const blocks = [...container.querySelectorAll<HTMLElement>('.term-blk')];
  if (!blocks.length) return;

  if (cmdEl) {
    cmdEl.dataset.ktyped = '1';
    cmdEl.dataset.kcmd = cmd;
    cmdEl.setAttribute('aria-label', cmd);
  }

  if (matchMedia('(prefers-reduced-motion:reduce)').matches || !cmdEl) {
    blocks.forEach((b) => b.classList.add('on'));
    return;
  }

  cmdEl.textContent = '';
  const charDelay = Math.max(14, Math.min(28, Math.round(520 / Math.max(1, cmd.length))));

  const run = () => {
    let i = 0;
    const typeCmd = () => {
      cmdEl.textContent = cmd.slice(0, ++i);
      if (i < cmd.length) {
        window.setTimeout(typeCmd, charDelay);
      } else {
        blocks.forEach((blk, j) => {
          window.setTimeout(() => {
            requestAnimationFrame(() => blk.classList.add('on'));
          }, j * staggerMs);
        });
      }
    };
    typeCmd();
  };

  new IntersectionObserver(
    (entries, obs) => {
      if (entries.some((x) => x.isIntersecting)) {
        obs.disconnect();
        run();
      }
    },
    { threshold: 0.15 }
  ).observe(container);
}

let cleanupExpAutoExpand: (() => void) | null = null;

function bindExperienceAutoExpand() {
  cleanupExpAutoExpand?.();
  cleanupExpAutoExpand = null;

  const containers = [$('#expList'), $('#expPodList')].filter((el): el is HTMLElement => Boolean(el));
  if (!containers.length) return;

  const canHover = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const cleanups: Array<() => void> = [];
  const controllers: Array<{ evaluateScroll: () => void }> = [];

  for (const container of containers) {
    const items = [...container.querySelectorAll<HTMLDetailsElement>('details.tr')];
    if (!items.length) continue;

    let hoverTimer = 0;
    let lastSwitchAt = 0;
    let isPointerInside = false;
    let pointerMovedAt = 0;
    let lastScrollTarget: HTMLDetailsElement | null = null;
    let suppressedItem: HTMLDetailsElement | null = null;

    const closeAllExcept = (target: HTMLDetailsElement | null, preserveAnchor: boolean) => {
      const openSiblings = items.filter((d) => d.open && d !== target);
      if (!openSiblings.length && (!target || target.open)) return false;

      let beforeTop = 0;
      let hasOpenAbove = false;
      if (preserveAnchor && target) {
        beforeTop = target.getBoundingClientRect().top;
        const targetIdx = items.indexOf(target);
        hasOpenAbove = openSiblings.some((sib) => items.indexOf(sib) < targetIdx);
      }

      openSiblings.forEach((sib) => {
        sib.open = false;
      });
      if (target && !target.open) {
        target.open = true;
      }

      if (preserveAnchor && target && hasOpenAbove) {
        const delta = target.getBoundingClientRect().top - beforeTop;
        if (Math.abs(delta) > 1) {
          window.scrollBy({ top: delta, behavior: 'instant' });
        }
      }

      lastSwitchAt = performance.now();
      return true;
    };

    const activate = (target: HTMLDetailsElement, source: 'hover' | 'scroll' | 'click') => {
      if (source !== 'click') {
        if (target.open) {
          // Ensure only one item stays open even if browser state drifted.
          if (items.some((d) => d.open && d !== target)) {
            closeAllExcept(target, true);
          }
          return;
        }
        if (suppressedItem === target) return;
      } else {
        suppressedItem = null;
      }

      closeAllExcept(target, true);
    };

    const onPointerEnterContainer = () => {
      isPointerInside = true;
    };
    const onPointerMoveContainer = () => {
      isPointerInside = true;
      pointerMovedAt = performance.now();
    };
    const onPointerLeaveContainer = () => {
      isPointerInside = false;
      clearTimeout(hoverTimer);
    };

    if (canHover) {
      container.addEventListener('pointerenter', onPointerEnterContainer);
      container.addEventListener('pointermove', onPointerMoveContainer, { passive: true });
      container.addEventListener('pointerleave', onPointerLeaveContainer);
      cleanups.push(() => {
        clearTimeout(hoverTimer);
        container.removeEventListener('pointerenter', onPointerEnterContainer);
        container.removeEventListener('pointermove', onPointerMoveContainer);
        container.removeEventListener('pointerleave', onPointerLeaveContainer);
      });
    }

    for (const item of items) {
      const summary = item.querySelector('summary');
      if (!summary) continue;

      const onSummaryClick = (e: Event) => {
        e.preventDefault();
        clearTimeout(hoverTimer);
        if (item.open) {
          item.open = false;
          suppressedItem = item;
          lastSwitchAt = performance.now();
        } else {
          activate(item, 'click');
        }
      };

      summary.addEventListener('click', onSummaryClick);
      cleanups.push(() => summary.removeEventListener('click', onSummaryClick));

      if (canHover) {
        const onItemEnter = () => {
          // Ignore hover re-entry fired purely because the user just clicked to close this row.
          if (suppressedItem === item && performance.now() - lastSwitchAt < 350) return;
          clearTimeout(hoverTimer);
          hoverTimer = window.setTimeout(() => {
            suppressedItem = null;
            activate(item, 'hover');
          }, 90);
        };
        const onItemLeave = () => {
          clearTimeout(hoverTimer);
          if (suppressedItem === item) suppressedItem = null;
        };
        item.addEventListener('pointerenter', onItemEnter);
        item.addEventListener('pointerleave', onItemLeave);
        cleanups.push(() => {
          item.removeEventListener('pointerenter', onItemEnter);
          item.removeEventListener('pointerleave', onItemLeave);
        });
      }
    }

    const evaluateScroll = () => {
      const now = performance.now();
      // Let active mouse movement control the hovered row without scroll fighting it.
      if (isPointerInside && now - pointerMovedAt < 650) return;
      if (now - lastSwitchAt < 180) return;

      const winRect = container.getBoundingClientRect();
      if (winRect.bottom < 80 || winRect.top > innerHeight - 80) return;

      const firstRect = items[0].getBoundingClientRect();
      const lastRect = items[items.length - 1].getBoundingClientRect();
      const probeY = Math.max(150, Math.min(innerHeight * 0.45, innerHeight - 160));

      if (probeY < firstRect.top - 48 || probeY > lastRect.bottom + 48) {
        lastScrollTarget = null;
        return;
      }

      // Prefer the item whose full box spans the probe line; fallback to nearest summary center.
      let target: HTMLDetailsElement | null = null;
      for (const item of items) {
        const r = item.getBoundingClientRect();
        if (r.top <= probeY && r.bottom >= probeY) {
          target = item;
          break;
        }
      }

      if (!target) {
        let bestDist = Infinity;
        for (const item of items) {
          const sum = item.querySelector('summary') || item;
          const r = sum.getBoundingClientRect();
          const dist = Math.abs(r.top + r.height / 2 - probeY);
          if (dist < bestDist) {
            bestDist = dist;
            target = item;
          }
        }
      }

      if (!target) return;

      if (lastScrollTarget && lastScrollTarget !== target && suppressedItem === lastScrollTarget) {
        suppressedItem = null;
      }
      lastScrollTarget = target;

      activate(target, 'scroll');
    };

    controllers.push({ evaluateScroll });
  }

  let scrollRaf = 0;
  const onScroll = () => {
    cancelAnimationFrame(scrollRaf);
    scrollRaf = requestAnimationFrame(() => {
      controllers.forEach((c) => c.evaluateScroll());
    });
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  cleanups.push(() => {
    cancelAnimationFrame(scrollRaf);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onScroll);
  });

  cleanupExpAutoExpand = () => {
    cleanups.forEach((fn) => fn());
  };
}

let projectsResizeObserver: ResizeObserver | null = null;
let projectsLayoutRaf = 0;

function bindProjectsMasonry(projEl: HTMLElement) {
  projectsResizeObserver?.disconnect();
  cancelAnimationFrame(projectsLayoutRaf);

  const ROW_UNIT = 2;
  const GAP_PX = 20;

  const layout = () => {
    const cards = [...projEl.children].filter((el): el is HTMLElement => el instanceof HTMLElement);
    const colCount = getComputedStyle(projEl).gridTemplateColumns.trim().split(/\s+/).filter(Boolean).length;

    if (colCount <= 1 || cards.length <= 1) {
      projEl.style.gridAutoRows = '';
      projEl.style.rowGap = `${GAP_PX}px`;
      cards.forEach((card) => {
        if (card.style.gridRowEnd) card.style.gridRowEnd = '';
      });
      return;
    }

    if (projEl.style.gridAutoRows !== `${ROW_UNIT}px`) {
      projEl.style.gridAutoRows = `${ROW_UNIT}px`;
    }
    if (projEl.style.rowGap !== '0px') {
      projEl.style.rowGap = '0px';
    }

    cards.forEach((card) => {
      const height = Math.ceil(card.getBoundingClientRect().height);
      const span = Math.max(1, Math.ceil((height + GAP_PX) / ROW_UNIT));
      const nextValue = `span ${span}`;
      if (card.style.gridRowEnd !== nextValue) {
        card.style.gridRowEnd = nextValue;
      }
    });
  };

  const schedule = () => {
    cancelAnimationFrame(projectsLayoutRaf);
    projectsLayoutRaf = requestAnimationFrame(layout);
  };

  layout();
  requestAnimationFrame(layout);
  document.fonts?.ready.then(schedule);

  projEl.querySelectorAll('img').forEach((img) => {
    if (!img.complete) {
      img.addEventListener('load', schedule, { once: true });
      img.addEventListener('error', schedule, { once: true });
    }
  });

  if (typeof ResizeObserver !== 'undefined') {
    projectsResizeObserver = new ResizeObserver(schedule);
    projectsResizeObserver.observe(projEl);
    [...projEl.children].forEach((child) => {
      if (child instanceof HTMLElement) projectsResizeObserver!.observe(child);
    });
  }
}

function bindMotionAndLabels(introText: string, totalYrs: number, projectsCount: number) {
  const sumT = $('#sumT');
  const sumBox = $('#sumBox');
  if (sumT && sumBox) {
    const run = () => {
      if (matchMedia('(prefers-reduced-motion:reduce)').matches) {
        sumT.textContent = introText;
        $('#sumC')?.remove();
        return;
      }
      let i = 0;
      const step = () => {
        sumT.textContent = introText.slice(0, ++i);
        if (i < introText.length) setTimeout(step, 14);
        else setTimeout(() => $('#sumC')?.remove(), 1800);
      };
      step();
    };
    new IntersectionObserver(
      (es, o) => {
        if (es[0]?.isIntersecting) {
          o.disconnect();
          run();
        }
      },
      { threshold: 0.3 }
    ).observe(sumBox);
  }

  const io = new IntersectionObserver(
    (es) =>
      es.forEach((x) => {
        if (x.isIntersecting) {
          x.target.classList.add('on');
          x.target.querySelectorAll<HTMLElement>('[data-w]').forEach((b) => (b.style.width = `${b.dataset.w}%`));
          io.unobserve(x.target);
        }
      }),
    { threshold: 0.1 }
  );
  document.querySelectorAll('.rv').forEach((n) => io.observe(n));

  const count = (el: HTMLElement | null, to: number, dec: number) => {
    if (!el) return;
    let s: number | null = null;
    const f = (t: number) => {
      s = s || t;
      const p = Math.min((t - s) / 1000, 1);
      el.textContent = (to * p).toFixed(dec);
      if (p < 1) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  };
  count($('#mYears'), totalYrs, 1);
  count($('#mProj'), projectsCount, 0);

  if (!matchMedia('(prefers-reduced-motion:reduce)').matches) {
    document.querySelectorAll<HTMLElement>('.tilt').forEach((c) => {
      c.addEventListener('mousemove', (e) => {
        const r = c.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5;
        const y = (e.clientY - r.top) / r.height - 0.5;
        c.style.transform = `perspective(700px) rotateY(${x * 9}deg) rotateX(${-y * 9}deg) translateZ(6px)`;
      });
      c.addEventListener('mouseleave', () => (c.style.transform = ''));
    });
  }

  document.querySelectorAll('.win').forEach((w) => {
    const h = w.querySelector('.tr.h');
    if (!h) return;
    const L = [...h.children].map((c) => c.textContent?.trim() || '');
    w.querySelectorAll<HTMLElement>('.tr:not(.h)>span,details.tr>summary>span').forEach((sp) => {
      const k = [...(sp.parentElement?.children || [])].indexOf(sp);
      if (L[k] != null) sp.dataset.l = L[k];
    });
  });
}

// ===== Dynamic ATS Resume PDF Generator (from Supabase data) =====
function buildPDF(D: PortfolioPayload) {
  const LM = 50;
  const Wd = 495;
  const TM = 800;
  const pages: string[][] = [[]];
  let y = TM;
  const A = (s: string) =>
    String(s)
      .replace(/[–—]/g, '-')
      .replace(/[×]/g, 'x')
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[^\x20-\x7E]/g, '')
      .replace(/[\\()]/g, '\\$&');
  const put = (x: number, t: string, f: number, sz: number) =>
    pages[pages.length - 1].push(`BT /F${f ? 2 : 1} ${sz} Tf ${x} ${y} Td (${t}) Tj ET`);
  const ln = (t: string, f = 0, sz = 10, ind = 0, bul = 0, gap = 0) => {
    const max = Math.floor((Wd - ind) / (sz * (f ? 0.56 : 0.52)));
    const rows: string[] = [];
    let cur = '';
    A(t)
      .split(' ')
      .forEach((w) => {
        if ((cur + ' ' + w).trim().length > max && cur) {
          rows.push(cur);
          cur = w;
        } else cur = (cur + ' ' + w).trim();
      });
    rows.push(cur);
    rows.forEach((r, i) => {
      if (y < 56) {
        pages.push([]);
        y = TM;
      }
      if (bul && !i) put(LM + ind - 10, '-', 0, sz);
      put(LM + ind, r, f, sz);
      y -= sz * 1.4;
    });
    y -= gap;
  };
  const hd = (t: string) => {
    y -= 8;
    ln(t, 1, 11);
    pages[pages.length - 1].push(`0.6 w ${LM} ${y + 11} m ${LM + Wd} ${y + 11} l S`);
    y -= 2;
  };

  const C_ = D.contact;
  const inc = D.resumeConfig?.include_sections || {};
  const show = (k: string) => inc[k] !== false;

  ln(D.profile?.name || 'Candidate', 1, 20, 0, 0, 2);
  ln(D.profile?.title || '', 0, 12);
  ln([C_.email, C_.phone, C_.location || D.profile?.location].filter(Boolean).join(' | '));
  if (D.socialLinks.length) {
    ln(D.socialLinks.map((s) => s.url).join(' | '));
  }
  if (D.resumeConfig?.header_note) {
    ln(D.resumeConfig.header_note, 0, 9.5, 0, 0, 2);
  }

  if (show('summary') && D.intro) {
    hd('SUMMARY');
    ln(D.intro);
  }
  if (show('skills') && Object.keys(D.skills).length) {
    hd('SKILLS');
    Object.entries(D.skills).forEach(([g, s]) => ln(`${g}: ${s.join(', ')}`, 0, 10, 0, 0, 2));
  }
  if (show('experience') && D.experience.length) {
    hd('WORK EXPERIENCE');
    D.experience.forEach((e) => {
      ln(`${e.role}, ${e.company}`, 1, 10.5);
      ln(`${fmt(e.from)} - ${fmt(e.to)}`, 0, 10, 0, 0, 2);
      e.roles.forEach((r) => ln(r, 0, 10, 14, 1));
      if (e.skills.length) ln(`Technologies: ${e.skills.join(', ')}`, 0, 10, 0, 0, 6);
    });
  }
  const resumeWorkProjects = D.workProjects || [];
  if (show('projects') && (resumeWorkProjects.length || D.projects.length)) {
    hd('PROJECTS');
    if (resumeWorkProjects.length) {
      resumeWorkProjects.forEach((wp) => {
        const rolePart = wp.role ? `${wp.role}${wp.company ? `, ${wp.company}` : ''}` : '';
        ln(rolePart ? `${wp.name} | ${rolePart}` : wp.name, 1, 10.5);
        const overviewItems = Array.isArray(wp.overview) ? wp.overview.filter((item) => item?.key && item?.value) : [];
        const hasVersionInOverview = overviewItems.some((item) => /version/i.test(item.key));
        if (wp.version && !hasVersionInOverview) {
          ln(`Versions: ${wp.version}`, 0, 9.5, 0, 0, 2);
        }
        if (overviewItems.length) {
          const groups: Array<{ name: string; rows: Array<{ key: string; value: string }> }> = [];
          const byGroup = new Map<string, Array<{ key: string; value: string }>>();
          for (const item of overviewItems) {
            const gName = (item.group || 'Overview').trim().replace(/:+$/, '') || 'Overview';
            let bucket = byGroup.get(gName);
            if (!bucket) {
              bucket = [];
              byGroup.set(gName, bucket);
              groups.push({ name: gName, rows: bucket });
            }
            bucket.push({ key: item.key.trim().replace(/:+$/, ''), value: item.value.trim() });
          }
          groups.forEach((grp) => {
            const summary = grp.rows.map((r) => `${r.key}: ${r.value}`).join(' | ');
            ln(`${grp.name}: ${summary}`, 0, 9.5, 0, 0, 2);
          });
        }
        wp.points.forEach((pt) => ln(pt, 0, 10, 14, 1));
        y -= 4;
      });
    } else {
      D.projects.forEach((p) => {
        ln(p.title, 1, 10.5);
        ln(p.desc);
        if (p.tech.length) ln(`Technologies: ${p.tech.join(', ')}`, 0, 10, 0, 0, 6);
      });
    }
  }
  if (show('education') && D.education.length) {
    hd('EDUCATION');
    D.education.forEach((e) =>
      ln(`${e.level}, ${e.institute}, ${e.yop}${e.marks && e.marks !== '-' ? ', ' + e.marks : ''}`, 0, 10, 0, 0, 2)
    );
  }
  if (show('certifications') && D.certs.length) {
    hd('CERTIFICATIONS');
    D.certs.forEach((c) => ln(`${c.name}, ${c.issuer}, ${fmt(c.from)}${c.to ? ' to ' + fmt(c.to) : ''}`, 0, 10, 0, 0, 2));
  }
  if (show('achievements') && D.achievements.length) {
    hd('ACHIEVEMENTS');
    D.achievements.forEach((a) => ln(`${a.title}: ${a.desc}`, 0, 10, 14, 1, 2));
  }

  const o: string[] = [];
  const add = (s: string) => o.push(s);
  add('<</Type/Catalog/Pages 2 0 R>>');
  add('');
  add('<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>');
  add('<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>');
  const kids: string[] = [];
  pages.forEach((pg) => {
    const c = pg.join('\n');
    add(`<</Length ${c.length}>>\nstream\n${c}\nendstream`);
    add(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>/Contents ${o.length} 0 R>>`
    );
    kids.push(`${o.length} 0 R`);
  });
  o[1] = `<</Type/Pages/Kids[${kids.join(' ')}]/Count ${kids.length}>>`;
  let out = '%PDF-1.4\n';
  const off: number[] = [];
  o.forEach((b, i) => {
    off.push(out.length);
    out += `${i + 1} 0 obj\n${b}\nendobj\n`;
  });
  const xr = out.length;
  out +=
    `xref\n0 ${o.length + 1}\n0000000000 65535 f \n` +
    off.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('') +
    `trailer\n<</Size ${o.length + 1}/Root 1 0 R>>\nstartxref\n${xr}\n%%EOF`;
  return new Blob([out], { type: 'application/pdf' });
}

(window as unknown as { getResume: () => void }).getResume = () => {
  if (!activePortfolio || !activePortfolio.profile) {
    const notice = $('#resumeToast');
    if (notice) {
      notice.textContent = 'Resume unavailable until profile data is published in Supabase.';
      notice.removeAttribute('hidden');
      setTimeout(() => notice.setAttribute('hidden', ''), 4000);
    }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(buildPDF(activePortfolio));
  const prefix = activePortfolio.resumeConfig?.filename_prefix || activePortfolio.profile.name.replace(/\s+/g, '_') + '_Resume';
  a.download = `${prefix}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};

// ===== Infrastructure SVG Background, Nav Highlight, Theme Switcher =====
function initChrome() {
  // Infrastructure SVG
  (() => {
    const P = (a: number[][]) => a.map((q) => q.join(',')).join(' ');
    const R = (n: number) => +n.toFixed(1);
    const T = (x: number, y: number, k: number, i: string) =>
      `<g transform="translate(${x} ${y})${k !== 1 ? ` scale(${k})` : ''}">${i}</g>`;
    const tx = (x: number, y: number, t: string, a = 'middle') => `<text x="${x}" y="${y}" text-anchor="${a}">${t}</text>`;
    const pk = (p: string, d: number, b: number) =>
      `<circle class="pk" r="3"><animateMotion dur="${d}s" begin="${b}s" repeatCount="indefinite" path="${p}"/></circle>`;
    const flow = (p: string, c = '', d = 3, n = 2) =>
      `<path class="fw ${c}" d="${p}"/>` + Array.from({ length: n }, (_, i) => pk(p, d, R((i * d) / n))).join('');
    const ring = (r: number, n: number, o = 0) =>
      Array.from({ length: n }, (_, k) => [R(r * Math.cos((k * 2 * Math.PI) / n + o)), R(r * Math.sin((k * 2 * Math.PI) / n + o))]);

    const rack = (d: number) => {
      let u = '';
      for (let k = 0; k < 4; k++) {
        const y = -32 + k * 17;
        u += `<rect class="s" x="-24" y="${y}" width="48" height="13" rx="2"/><circle class="led" cx="-18" cy="${y + 6.5}" r="1.8" style="animation-delay:${R(d + k * 0.37)}s"/><path class="s" d="M-10,${y + 4.5} H18 M-10,${y + 8.5} H18" stroke-opacity=".5"/><circle class="s" cx="21" cy="${y + 6.5}" r="0.1"/>`;
      }
      return `<rect class="f a" x="-30" y="-38" width="60" height="76" rx="4"/>${u}<path class="s" d="M-26,38 v4 M26,38 v4"/>`;
    };
    const pod = (x: number, y: number, d: number, c = '') =>
      `<g class="pod ${c}" style="animation-delay:${d}s" transform="translate(${x} ${y})"><rect class="f g" x="-8" y="-6" width="16" height="12" rx="2"/><path class="s g" d="M-3,-6 V6 M3,-6 V6" stroke-opacity=".6"/></g>`;
    const user = `<rect class="f" x="-20" y="-16" width="40" height="26" rx="3"/><path class="s" d="M-27,16 H27 L21,10 H-21 Z"/><circle class="s a" cx="0" cy="-5" r="4"/><path class="s a" d="M-9,5 q9,-10 18,0"/>`;
    const cloud = `<path class="f a" d="M-22,14 C-36,14 -36,-6 -20,-6 C-18,-22 6,-26 12,-10 C30,-12 36,14 20,14 Z"/><circle class="s a" cx="-1" cy="2" r="8"/><path class="s a" d="M-9,2 H7 M-1,-6 q-5,8 0,16 M-1,-6 q5,8 0,16"/>`;
    const waf = `<path class="f g" d="M0,-24 L20,-16 V2 C20,14 8,22 0,26 C-8,22 -20,14 -20,2 V-16 Z"/><path class="s g" d="M-20,-3 H20 M-17,9 H15 M-6,-18 V-3 M7,-3 V9 M-3,9 V20" stroke-opacity=".75"/>`;
    const alb = `<polygon class="f o alb" points="${P(ring(28, 6, Math.PI / 6))}"/><path class="s o" d="M-15,0 H-3 M-3,0 L10,-11 M-3,0 H10 M-3,0 L10,11"/><circle class="dt o" cx="12" cy="-12" r="2.4"/><circle class="dt o" cx="12" cy="0" r="2.4"/><circle class="dt o" cx="12" cy="12" r="2.4"/>`;
    const db = (c: string) =>
      `<path class="f ${c}" d="M-17,-16 v32 a17,6 0 0 0 34,0 v-32"/><ellipse class="f ${c}" cx="0" cy="-16" rx="17" ry="6"/><path class="s ${c}" d="M-17,-3 a17,6 0 0 0 34,0 M-17,9 a17,6 0 0 0 34,0"/>`;
    const s3 = `<path class="f o" d="M-20,-12 L-15,20 Q0,27 15,20 L20,-12"/><ellipse class="f o" cx="0" cy="-12" rx="20" ry="6"/><path class="s o" d="M-17.5,2 Q0,9 17.5,2"/>`;
    const git = `<circle class="s a" cx="-10" cy="-13" r="4"/><circle class="s a" cx="-10" cy="13" r="4"/><circle class="s a" cx="11" cy="-4" r="4"/><path class="s a" d="M-10,-9 V9 M-10,3 C-10,-4 11,3 11,0"/>`;
    const gear = `<g class="spin"><circle class="s a" r="10"/><circle class="s a" r="4"/>${Array.from({ length: 8 }, (_, k) => {
      const a = (k * Math.PI) / 4,
        c = Math.cos(a),
        n = Math.sin(a);
      return `<path class="s a" style="stroke-width:3.2" d="M${R(11 * c)},${R(11 * n)} L${R(15.5 * c)},${R(15.5 * n)}"/>`;
    }).join('')}</g>`;
    const scan = `<path class="f g" d="M0,-18 L15,-12 V2 C15,11 6,16 0,19 C-6,16 -15,11 -15,2 V-12 Z"/><path class="s g scan" d="M-12,0 H12"/><path class="s g" d="M-6,1 L-2,6 L7,-6"/>`;
    const reg = `<rect class="f a" x="-18" y="2" width="15" height="11" rx="1.5"/><rect class="f a" x="-1" y="2" width="15" height="11" rx="1.5"/><rect class="f a" x="-10" y="-11" width="15" height="11" rx="1.5"/><path class="s a" d="M-22,17 H22"/>`;
    const argo = `<g class="spin"><path class="s o" d="M-11,0 A11,11 0 0 1 8,-8 M8,-8 L10,-14 M8,-8 L2,-7"/><path class="s o" d="M11,0 A11,11 0 0 1 -8,8 M-8,8 L-10,14 M-8,8 L-2,7"/></g><circle class="dt o" r="2.5"/>`;
    const helm = `<g class="spin slow"><polygon class="f a" points="${P(ring(15, 7, -Math.PI / 2))}"/>${ring(15, 7, -Math.PI / 2)
      .map((p) => `<path class="s a" d="M0,0 L${p[0]},${p[1]}"/><circle class="dt" cx="${p[0]}" cy="${p[1]}" r="2.2"/>`)
      .join('')}<circle class="s a" r="4"/></g>`;
    const lock = `<rect class="f g" x="-9" y="-2" width="18" height="14" rx="2"/><path class="s g" d="M-5,-2 V-7 a5,5 0 0 1 10,0 V-2"/><circle class="dt g" cx="0" cy="5" r="1.8"/>`;
    const bell = `<path class="f o" d="M-8,7 V-2 a8,8 0 0 1 16,0 V7 L11,10 H-11 Z"/><path class="s o" d="M-3,13 a3,3 0 0 0 6,0"/>`;
    const logs = `<rect class="f" x="-9" y="-12" width="18" height="24" rx="2"/><path class="s" d="M-5,-6 H5 M-5,-1 H5 M-5,4 H2"/>`;
    const dash = (w: number, h: number) => {
      const x0 = -w / 2,
        y0 = -h / 2;
      return `<rect class="f o" x="${x0}" y="${y0}" width="${w}" height="${h}" rx="8"/><path class="s" d="M${x0},${y0 + 20} H${w / 2}" stroke-opacity=".6"/><circle class="dt r" cx="${x0 + 12}" cy="${y0 + 10}" r="3"/><circle class="dt o" cx="${x0 + 24}" cy="${y0 + 10}" r="3"/><circle class="dt g" cx="${x0 + 36}" cy="${y0 + 10}" r="3"/><path class="s" d="M-100,50 H-5 M-100,28 H-5 M-100,6 H-5 M-100,-16 H-5" stroke-opacity=".22"/><path class="s o" style="stroke-width:1.1;stroke-opacity:.35" d="M-100,36 L-86,22 L-72,30 L-58,8 L-44,16 L-30,-6 L-16,4 L-5,-12"/><path class="s o ecg" d="M-100,36 L-86,22 L-72,30 L-58,8 L-44,16 L-30,-6 L-16,4 L-5,-12"/>${[
        22, 34, 18, 40, 28, 46,
      ]
        .map(
          (v, i) =>
            `<rect class="br" x="${14 + i * 15}" y="${50 - v}" width="9" height="${v}" rx="1.5" fill="var(--oc)" fill-opacity=".6" style="animation-delay:${R(i * 0.3)}s"/>`
        )
        .join('')}<path class="s a" d="M16,-22 a20,20 0 0 1 40,0" style="stroke-dasharray:3 4"/>${tx(36, -14, 'cpu 62%')}`;
    };

    let s = '';
    s += tx(448, 28, 'ci/cd pipeline', 'start');
    (
      [
        [470, git, 'git push'],
        [590, gear, 'build'],
        [710, scan, 'trivy scan'],
        [830, reg, 'ecr registry'],
        [950, argo, 'argocd sync'],
      ] as Array<[number, string, string]>
    ).forEach(([x, i, l], k) => {
      s += T(x, 54, 0.85, i) + tx(x, 88, l) + (k < 4 ? flow(`M${x + 26},54 H${x + 94}`, 'b', 2, 1) : '');
    });
    s += flow('M978,54 H1034 V122', '', 2.6, 2);
    s += `<rect class="dz" x="385" y="104" width="690" height="590" rx="18"/>` + tx(400, 122, 'vpc · 10.0.0.0/16 · eks-cluster prod', 'start') + T(1034, 140, 0.9, helm) + tx(1012, 144, 'control plane', 'end');

    const cy0 = 400;
    s += T(80, cy0, 1, user) + tx(80, cy0 + 44, 'clients') + T(170, cy0, 1, cloud) + tx(170, cy0 + 44, 'route53 · cdn') + T(255, cy0, 1, waf) + tx(255, cy0 + 44, 'waf') + T(340, cy0, 1, alb) + tx(340, cy0 + 46, 'alb · ingress');
    ['M110,400 H132', 'M208,400 H233', 'M278,400 H310'].forEach((p) => (s += flow(p, '', 1.2, 1)));

    (
      [
        [220, 'us-east-1a', '10.0.1.0/24'],
        [400, 'us-east-1b', '10.0.2.0/24'],
        [580, 'us-east-1c', '10.0.3.0/24'],
      ] as Array<[number, string, string]>
    ).forEach(([cy, az, cd], i) => {
      const ing = `M368,400 H378 V${cy + 8} H441`;
      s += flow(ing, '', 3.2, 2);
      s += `<rect class="dz" x="420" y="${cy - 65}" width="620" height="130" rx="14" style="animation-duration:10s"/>` + tx(436, cy - 48, `${az} · ${cd}`, 'start');
      [475, 675, 875].forEach((x, j) => {
        const d = R(i * 0.6 + j * 0.45);
        s +=
          T(x, cy + 8, 0.9, rack(d)) +
          tx(x, cy + 58, 'ec2 worker') +
          [
            [42, -14],
            [64, -14],
            [42, 8],
            [64, 8],
            [42, 30],
            [64, 30],
          ]
            .map(([dx, dy], k) => pod(x + dx, cy + dy, R(d + k * 0.35)))
            .join('');
        if (j < 2) s += flow(`M${x + 84},${cy + 8} H${x + 192}`, 'b', 2.4, 1);
      });
      if (i === 1) s += pod(761, 386, 0, 'hpa');
    });

    s +=
      `<rect class="dz" x="1090" y="130" width="245" height="215" rx="14"/>` +
      tx(1106, 150, 'data tier · private subnets', 'start') +
      T(1145, 235, 1, db('a')) +
      tx(1145, 276, 'primary') +
      T(1215, 235, 1, db('')) +
      tx(1215, 276, 'replica') +
      T(1290, 235, 1, s3) +
      tx(1290, 276, 's3') +
      flow('M1166,235 H1194', '', 1.4, 1) +
      flow('M1236,235 H1266', 'b', 2, 1);

    s +=
      `<rect class="dz" x="1090" y="400" width="245" height="285" rx="14"/>` +
      tx(1106, 420, 'observability · prometheus · grafana', 'start') +
      T(1212, 525, 1, dash(215, 130)) +
      T(1135, 636, 1.1, lock) +
      tx(1135, 666, 'vault') +
      T(1212, 636, 1.1, bell) +
      tx(1212, 666, 'alerts') +
      T(1290, 636, 1.1, logs) +
      tx(1290, 666, 'logs');

    s += flow('M960,228 H1056 V232 H1124', '', 3.4, 2) + flow('M960,408 H1056 V240 H1124', '', 4, 1) + flow('M960,588 H1056 V530 H1103', 'b', 3.6, 2);

    document.body.insertAdjacentHTML(
      'afterbegin',
      `<svg id="infra" viewBox="25 0 1340 740" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"><g id="pg">${s}</g></svg>`
    );

    const svg = $<SVGSVGElement>('#infra');
    if (svg) {
      if (matchMedia('(prefers-reduced-motion:reduce)').matches) {
        svg.querySelectorAll('animateMotion').forEach((n) => n.remove());
      } else {
        addEventListener('mousemove', (e) => {
          const pg = $('#pg');
          if (pg) {
            pg.style.transform = `translate(${-(e.clientX / innerWidth - 0.5) * 16}px,${-(e.clientY / innerHeight - 0.5) * 12}px)`;
          }
        });
        document.addEventListener('visibilitychange', () => (document.hidden ? svg.pauseAnimations() : svg.unpauseAnimations()));
      }
      const fit = () => {
        const a = innerWidth / innerHeight;
        svg.setAttribute('viewBox', a < 1 ? '385 96 700 610' : '25 0 1340 740');
        svg.setAttribute('preserveAspectRatio', a < 1.55 || a > 2.05 ? 'xMidYMid meet' : 'xMidYMid slice');
      };
      fit();
      let rt: number | undefined;
      addEventListener('resize', () => {
        clearTimeout(rt);
        rt = window.setTimeout(fit, 120);
      });
      addEventListener('orientationchange', fit);
    }
  })();

  // Nav highlight
  (() => {
    const nav = $('nav');
    const ni = $('#ni');
    if (!nav || !ni) return;
    const links = [...nav.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
    const secs = links.map((a) => document.getElementById(a.getAttribute('href')!.slice(1)));
    let cur = -1;
    const mark = (i: number) => {
      if (i === cur || !links[i]) return;
      cur = i;
      links.forEach((a, k) => {
        a.classList.toggle('on', k === i);
        if (k === i) a.setAttribute('aria-current', 'true');
        else a.removeAttribute('aria-current');
      });
      const a = links[i];
      ni.style.left = a.offsetLeft + 12 + 'px';
      ni.style.width = a.offsetWidth - 24 + 'px';
      ni.style.opacity = '1';
      nav.scrollTo({ left: a.offsetLeft - nav.clientWidth / 2 + a.offsetWidth / 2, behavior: 'smooth' });
    };
    const calc = () => {
      const probe = Math.max(160, innerHeight * 0.35);
      let i = 0;
      secs.forEach((s, k) => {
        if (s && s.getBoundingClientRect().top <= probe) i = k;
      });
      if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) i = secs.length - 1;
      mark(i);
    };
    let t = 0;
    addEventListener(
      'scroll',
      () => {
        cancelAnimationFrame(t);
        t = requestAnimationFrame(calc);
      },
      { passive: true }
    );
    const re = () => {
      cur = -1;
      calc();
    };
    addEventListener('resize', re);
    re();
    document.fonts?.ready.then(re);
  })();

  // Theme switcher
  (() => {
    const r = document.documentElement;
    const b = $('#tg');
    if (!b) return;
    const set = (t: string) => {
      r.dataset.theme = t;
      b.setAttribute('aria-checked', String(t === 'dark'));
      b.setAttribute('aria-label', 'Switch to ' + (t === 'dark' ? 'light' : 'dark') + ' theme');
      try {
        localStorage.setItem('th', t);
      } catch {
        // ignore storage errors
      }
    };
    set(r.dataset.theme || 'dark');
    b.addEventListener('click', () => set(r.dataset.theme === 'dark' ? 'light' : 'dark'));
  })();
}

async function boot() {
  initChrome();

  try {
    const res = await fetch('/api/portfolio');
    const data = (await res.json()) as PortfolioPayload;
    if (!res.ok) {
      const banner = $('#dbNotice');
      if (banner) {
        banner.textContent = data.error || 'Unable to load portfolio from Supabase.';
        banner.removeAttribute('hidden');
      }
      renderPortfolio({
        configured: Boolean(data.configured),
        profile: null,
        intro: '',
        experience: [],
        workProjects: [],
        education: [],
        certs: [],
        skills: {},
        achievements: [],
        projects: [],
        contact: { email: '', phone: '', location: '', whatsappUrl: '', instagramUrl: '' },
        socialLinks: [],
        resumeConfig: null,
        websiteConfig: null,
      });
      return;
    }
    renderPortfolio(data);
  } catch {
    const banner = $('#dbNotice');
    if (banner) {
      banner.textContent = 'Unable to reach portfolio API. Verify server and Supabase connection.';
      banner.removeAttribute('hidden');
    }
    const contactEl = $('#contactList');
    if (contactEl) {
      contactEl.className = '';
      contactEl.innerHTML = renderEmptyWindow('kubectl get ingress contact', 'Contact details temporarily unavailable.');
    }
    renderContactForm();
    bindMotionAndLabels('', 0, 0);
    bindKubectlTypingAnimations();
  }
}

boot();
