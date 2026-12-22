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
    const totalCerts = D.certs.length;
    const expRatio = totalYrs > 0 ? Math.min(1, Math.max(0.25, totalYrs / 5)) : 0;
    const projRatio = projectsCount > 0 ? Math.min(1, Math.max(0.25, projectsCount / Math.max(projectsCount, 5))) : 0;
    const certRatio = totalCerts > 0 ? okc / totalCerts : 0;

    aboutEl.innerHTML =
      `<h2 class="rv">About me<code>kubectl describe</code></h2><p class="sub rv">Live metrics queried from Supabase PostgreSQL.</p><div class="grid">` +
      W(
        `kubectl describe engineer ${slug}`,
        `<div class="kv"><span class="k">Name:</span><span>${E(D.profile?.name || '—')}</span></div>` +
          `<div class="kv"><span class="k">Role:</span><span>${E(D.profile?.title || '—')}</span></div>` +
          `<div class="kv"><span class="k">Location:</span><span>${E(locationText)}</span></div>` +
          `<div class="kv"><span class="k">Summary:</span><span id="sumBox" class="sg"><span class="sg1">${E(summaryText)}</span><span class="sg2"><span id="sumT"></span><span class="cur" id="sumC"></span></span></span></div>`
      ) +
      `<div class="win card rv mon-card" id="monPanel">` +
      `<div class="wb mon-hd">` +
      `<svg class="mon-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12h4l3-7 4 14 3-7h6"/></svg>` +
      `<span class="mon-title">engineer-metrics</span>` +
      `<span class="st">Live</span>` +
      `</div>` +
      `<div class="wc mon-body"><div class="mon-grid">` +
      `<div class="mon-col">` +
      `<div class="mon-badge" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path class="mon-hand" d="M12 7v5l3.2 2.4"/></svg></div>` +
      `<div class="mon-val"><span class="mon-num" id="mYears" data-to="${totalYrs}" data-dec="1">0.0</span><span class="mon-suf">yrs</span></div>` +
      `<div class="mon-lbl">Experience</div>` +
      `<div class="mon-bar"><span style="--p:${expRatio.toFixed(3)}"></span></div>` +
      `</div>` +
      `<div class="mon-col">` +
      `<div class="mon-badge" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4.8 13L8.4 10.9V6.7L12 4.6l3.6 2.1v4.2L19.2 13v4.2l-3.6 2.1L12 17.2l-3.6 2.1-3.6-2.1Z"/><path d="M8.4 6.7L12 8.8l3.6-2.1M12 8.8V13"/><path d="M8.4 10.9L12 13l3.6-2.1"/><path d="M4.8 13l3.6 2.1L12 13l3.6 2.1L19.2 13"/><path d="M12 13v4.2M8.4 15.1v4.2M15.6 15.1v4.2"/></svg></div>` +
      `<div class="mon-val"><span class="mon-num" id="mProj" data-to="${projectsCount}" data-dec="0">0</span><span class="mon-suf">+</span></div>` +
      `<div class="mon-lbl">Projects delivered</div>` +
      `<div class="mon-bar"><span style="--p:${projRatio.toFixed(3)}"></span></div>` +
      `</div>` +
      `<div class="mon-col">` +
      `<div class="mon-badge" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.2c1.2 0 1.7 1 2.8 1.3 1.1.3 2.1-.3 2.9.5s.2 1.8.5 2.9c.3 1.1 1.3 1.6 1.3 2.8s-1 1.7-1.3 2.8c-.3 1.1.3 2.1-.5 2.9s-1.8.2-2.9.5c-1.1.3-1.6 1.3-2.8 1.3s-1.7-1-2.8-1.3c-1.1-.3-2.1.3-2.9-.5s-.2-1.8-.5-2.9c-.3-1.1-1.3-1.6-1.3-2.8s1-1.7 1.3-2.8c.3-1.1-.3-2.1.5-2.9s1.8-.2 2.9-.5c1.1-.3 1.6-1.3 2.8-1.3Z"/><path d="M12 6.3l.9 2.2 2.3.1-1.8 1.6.6 2.3-2-1.3-2 1.3.6-2.3-1.8-1.6 2.3-.1Z" fill="currentColor" stroke="currentColor" stroke-width=".5"/><path d="M8.5 15.8L6.7 21l2.6-1.1 1.4 1.9L12 17.2"/><path d="M15.5 15.8L17.3 21l-2.6-1.1-1.4 1.9L12 17.2"/></svg></div>` +
      `<div class="mon-val"><span class="mon-num" id="mCerts" data-to="${okc}" data-dec="0">0</span><span class="mon-suf">/${totalCerts}</span></div>` +
      `<div class="mon-lbl">Valid certs</div>` +
      `<div class="mon-bar"><span style="--p:${certRatio.toFixed(3)}"></span></div>` +
      `</div>` +
      `</div></div></div></div>`;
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

  const reduceMotion = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const count = (el: HTMLElement | null, to: number, dec: number, delay = 0) => {
    if (!el) return;
    if (reduceMotion) {
      el.textContent = to.toFixed(dec);
      return;
    }
    window.setTimeout(() => {
      let s: number | null = null;
      const durMs = 1050;
      const f = (t: number) => {
        if (s === null) s = t;
        const p = Math.min((t - s) / durMs, 1);
        const eased = 1 - Math.pow(1 - p, 3);
        el.textContent = (to * eased).toFixed(dec);
        if (p < 1) requestAnimationFrame(f);
        else el.textContent = to.toFixed(dec);
      };
      requestAnimationFrame(f);
    }, delay);
  };
  const runCounters = () => {
    const mYearsEl = $('#mYears');
    const mProjEl = $('#mProj');
    const mCertsEl = $('#mCerts');
    count(mYearsEl, mYearsEl?.dataset.to ? Number(mYearsEl.dataset.to) : totalYrs, 1, 100);
    count(mProjEl, mProjEl?.dataset.to ? Number(mProjEl.dataset.to) : projectsCount, 0, 220);
    if (mCertsEl) count(mCertsEl, mCertsEl.dataset.to ? Number(mCertsEl.dataset.to) : 0, 0, 340);
  };
  const monPanel = $('#monPanel');
  if (monPanel && !reduceMotion) {
    new IntersectionObserver(
      (es, o) => {
        if (es[0]?.isIntersecting) {
          o.disconnect();
          runCounters();
        }
      },
      { threshold: 0.2 }
    ).observe(monPanel);
  } else {
    runCounters();
  }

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

// ===== Modern Executive ATS-Friendly Resume PDF Generator (from Supabase data) =====
function buildPDF(D: PortfolioPayload) {
  // A4 dimensions in points
  const PW = 595.28;
  const PH = 841.89;
  const LM = 42;
  const RM = 42;
  const Wd = PW - LM - RM; // 511.28pt
  const TOP_P1 = 804;
  const TOP_NEXT = 788;
  const BOT = 52;

  // Palette (0..1 RGB) — refined executive navy, steel blue & slate (prints crisply in B&W too)
  const COL = {
    navy: '0.086 0.227 0.420', // #163A6B primary executive navy
    accent: '0.114 0.388 0.722', // #1D63B8 crisp steel-blue accent
    navySoft: '0.169 0.357 0.580', // #2B5B94 secondary accent
    ink: '0.059 0.090 0.165', // #0F172A deep slate ink
    body: '0.141 0.188 0.255', // #243041 readable charcoal body
    muted: '0.322 0.376 0.443', // #526071 metadata / subtitles
    subtle: '0.482 0.529 0.580', // #7B8794 footer / separators
    ok: '0.043 0.478 0.325', // #0B7A53 running / active text
    okBg: '0.902 0.965 0.941', // #E6F6F0 running pill bg
    okLine: '0.710 0.886 0.824', // #B5E2D2 running pill border
    pillBg: '0.933 0.957 0.984', // #EEF4FB neutral/date pill bg
    pillLine: '0.824 0.878 0.937', // #D2E0EF neutral/date pill border
    zebra: '0.973 0.980 0.988', // #F8FAFC subtle alternating row
    headerBg: '0.957 0.969 0.984', // #F4F7FB masthead tint
    rule: '0.796 0.835 0.882', // #CBD5E1 section divider
    hair: '0.886 0.910 0.941', // #E2E8F0 subtle row separator
    tint: '0.945 0.961 0.980', // #F1F5FA project card header bg
    tintLine: '0.835 0.878 0.925', // #D5E0EC project card border
  };

  // Standard Adobe AFM character widths (1/1000 em) for ASCII 32..126
  const HW_REG: Record<number, number> = {
    32:278,33:278,34:355,35:556,36:556,37:889,38:667,39:191,40:333,41:333,42:389,43:584,44:278,45:333,46:278,47:278,
    48:556,49:556,50:556,51:556,52:556,53:556,54:556,55:556,56:556,57:556,58:278,59:278,60:584,61:584,62:584,63:556,
    64:1015,65:667,66:667,67:722,68:722,69:667,70:611,71:778,72:722,73:278,74:500,75:667,76:556,77:833,78:722,79:778,
    80:667,81:778,82:722,83:667,84:611,85:722,86:667,87:944,88:667,89:667,90:611,91:278,92:278,93:278,94:469,95:556,
    96:333,97:556,98:556,99:500,100:556,101:556,102:278,103:556,104:556,105:222,106:222,107:500,108:222,109:833,
    110:556,111:556,112:556,113:556,114:333,115:500,116:278,117:556,118:500,119:722,120:500,121:500,122:500,123:334,
    124:260,125:334,126:584,
  };
  const HW_BOLD: Record<number, number> = {
    32:278,33:333,34:474,35:556,36:556,37:889,38:722,39:238,40:333,41:333,42:389,43:584,44:278,45:333,46:278,47:278,
    48:556,49:556,50:556,51:556,52:556,53:556,54:556,55:556,56:556,57:556,58:333,59:333,60:584,61:584,62:584,63:611,
    64:975,65:722,66:722,67:722,68:722,69:667,70:611,71:778,72:722,73:278,74:556,75:722,76:611,77:833,78:722,79:778,
    80:667,81:778,82:722,83:667,84:611,85:722,86:667,87:944,88:667,89:667,90:611,91:333,92:278,93:333,94:584,95:556,
    96:333,97:556,98:611,99:556,100:611,101:556,102:333,103:611,104:611,105:278,106:278,107:556,108:278,109:889,
    110:611,111:611,112:611,113:611,114:389,115:556,116:333,117:611,118:556,119:778,120:556,121:556,122:500,123:389,
    124:280,125:389,126:584,
  };

  // Font indices: 1=Helvetica, 2=Helvetica-Bold, 3=Helvetica-Oblique, 4=Helvetica-BoldOblique
  type FontId = 1 | 2 | 3 | 4;
  type PdfLink = { rect: [number, number, number, number]; uri: string };
  type PdfPage = { ops: string[]; links: PdfLink[] };

  const normalize = (s: unknown): string =>
    String(s ?? '')
      .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, ' ')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .replace(/[—]/g, ' - ')
      .replace(/[–]/g, '\u0002') // marker -> WinAnsi en-dash \226
      .replace(/[•]/g, '\u0001') // marker -> WinAnsi bullet \225
      .replace(/[·]/g, '\u0003') // marker -> WinAnsi middle dot \267
      .replace(/[×]/g, 'x')
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[→⇒]/g, '->')
      .replace(/[≥]/g, '>=')
      .replace(/[≤]/g, '<=')
      .replace(/[…]/g, '...')
      .replace(/[^\x01-\x03\x20-\x7E]/g, '')
      .trim();

  const escPdf = (norm: string): string =>
    norm
      .replace(/[\\()]/g, '\\$&')
      .replace(/\u0001/g, '\\225')
      .replace(/\u0002/g, '\\226')
      .replace(/\u0003/g, '\\267');

  const escUri = (uri: string): string => uri.replace(/[^\x20-\x7E]/g, '').replace(/[\\()]/g, '\\$&');

  const strWidth = (norm: string, sz: number, f: FontId = 1, charSpace = 0): number => {
    const tbl = f === 2 || f === 4 ? HW_BOLD : HW_REG;
    let w = 0;
    for (let i = 0; i < norm.length; i++) {
      const code = norm.charCodeAt(i);
      if (code === 1) w += 350; // bullet
      else if (code === 2) w += 556; // en-dash
      else if (code === 3) w += f === 2 || f === 4 ? 333 : 278; // middle dot
      else w += tbl[code] ?? 556;
    }
    const cs = charSpace && norm.length > 1 ? charSpace * (norm.length - 1) : 0;
    return (w / 1000) * sz + cs;
  };

  const wrap = (raw: unknown, maxW: number, sz: number, f: FontId = 1, charSpace = 0): string[] => {
    const text = normalize(raw);
    if (!text) return [];
    const words = text.split(' ');
    const lines: string[] = [];
    let cur = '';
    for (const w of words) {
      if (!w) continue;
      const cand = cur ? `${cur} ${w}` : w;
      if (strWidth(cand, sz, f, charSpace) <= maxW) {
        cur = cand;
      } else {
        if (cur) lines.push(cur);
        // Break overly long single token (e.g., long URL/identifier) cleanly
        if (strWidth(w, sz, f, charSpace) > maxW) {
          let chunk = '';
          for (const ch of w) {
            if (chunk && strWidth(chunk + ch, sz, f, charSpace) > maxW) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          cur = chunk;
        } else {
          cur = w;
        }
      }
    }
    if (cur) lines.push(cur);
    return lines;
  };

  const cleanUrlLabel = (raw: string): string =>
    raw
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .replace(/\/+$/, '');

  const pages: PdfPage[] = [{ ops: [], links: [] }];
  const curPage = () => pages[pages.length - 1];
  let y = TOP_P1;

  const r2 = (n: number) => n.toFixed(2);
  const drawRect = (x: number, ry: number, w: number, h: number, fillRgb: string, strokeRgb?: string, lw = 0.5) => {
    const ops = curPage().ops;
    ops.push(`q ${fillRgb} rg ${r2(x)} ${r2(ry)} ${r2(w)} ${r2(h)} re f Q`);
    if (strokeRgb) {
      ops.push(`q ${strokeRgb} RG ${lw} w ${r2(x)} ${r2(ry)} ${r2(w)} ${r2(h)} re S Q`);
    }
  };
  const drawLine = (x1: number, y1: number, x2: number, y2: number, rgb: string, lw = 0.5) => {
    curPage().ops.push(`q ${rgb} RG ${lw} w ${r2(x1)} ${r2(y1)} m ${r2(x2)} ${r2(y2)} l S Q`);
  };
  const drawRoundRect = (
    x: number,
    ry: number,
    w: number,
    h: number,
    rad: number,
    fillRgb: string,
    strokeRgb?: string,
    lw = 0.5
  ) => {
    const r = Math.min(rad, w / 2, h / 2);
    const k = r * 0.5523;
    const x2 = x + w;
    const y2 = ry + h;
    const path = [
      `${r2(x + r)} ${r2(ry)} m`,
      `${r2(x2 - r)} ${r2(ry)} l`,
      `${r2(x2 - r + k)} ${r2(ry)} ${r2(x2)} ${r2(ry + r - k)} ${r2(x2)} ${r2(ry + r)} c`,
      `${r2(x2)} ${r2(y2 - r)} l`,
      `${r2(x2)} ${r2(y2 - r + k)} ${r2(x2 - r + k)} ${r2(y2)} ${r2(x2 - r)} ${r2(y2)} c`,
      `${r2(x + r)} ${r2(y2)} l`,
      `${r2(x + r - k)} ${r2(y2)} ${r2(x)} ${r2(y2 - r + k)} ${r2(x)} ${r2(y2 - r)} c`,
      `${r2(x)} ${r2(ry + r)} l`,
      `${r2(x)} ${r2(ry + r - k)} ${r2(x + r - k)} ${r2(ry)} ${r2(x + r)} ${r2(ry)} c h`,
    ].join(' ');
    const ops = curPage().ops;
    ops.push(`q ${fillRgb} rg ${path} f Q`);
    if (strokeRgb) ops.push(`q ${strokeRgb} RG ${lw} w ${path} S Q`);
  };
  const drawText = (
    x: number,
    ty: number,
    norm: string,
    sz: number,
    f: FontId = 1,
    rgb = COL.body,
    charSpace = 0
  ) => {
    if (!norm) return;
    const csCmd = charSpace ? `${r2(charSpace)} Tc ` : '';
    const resetCs = charSpace ? '0 Tc ' : '';
    curPage().ops.push(`q ${rgb} rg BT /F${f} ${sz} Tf ${csCmd}${r2(x)} ${r2(ty)} Td (${escPdf(norm)}) Tj ${resetCs}ET Q`);
  };
  const addLink = (x: number, ty: number, w: number, sz: number, rawUri: string) => {
    const href = safeHref(rawUri);
    if (!href || w <= 0) return;
    curPage().links.push({
      rect: [Number(r2(x)), Number(r2(ty - 2)), Number(r2(x + w)), Number(r2(ty + sz * 0.95))],
      uri: href,
    });
  };
  const drawPill = (
    x: number,
    baselineY: number,
    text: string,
    opts: { sz?: number; f?: FontId; fg?: string; bg?: string; border?: string; padX?: number; padY?: number; uri?: string } = {}
  ): number => {
    const sz = opts.sz ?? 7.4;
    const f = opts.f ?? 2;
    const padX = opts.padX ?? 6;
    const padY = opts.padY ?? 2.8;
    const norm = normalize(text);
    const tw = strWidth(norm, sz, f);
    const w = tw + padX * 2;
    const h = sz * 0.72 + padY * 2;
    const ry = baselineY - padY + 0.3;
    drawRoundRect(x, ry, w, h, h / 2, opts.bg ?? COL.pillBg, opts.border ?? COL.pillLine, 0.45);
    drawText(x + padX, baselineY + 0.2, norm, sz, f, opts.fg ?? COL.navy);
    if (opts.uri) addLink(x, baselineY, w, sz + padY, opts.uri);
    return w;
  };

  const candName = normalize(D.profile?.name || 'Candidate');
  const candTitle = normalize(D.profile?.title || '');
  const C_ = D.contact;

  const newPage = () => {
    pages.push({ ops: [], links: [] });
    drawRect(0, PH - 4.5, PW, 4.5, COL.navy);
    drawRect(0, PH - 4.5, 118, 4.5, COL.accent);
    // Subtle continuation header
    const hy = PH - 28;
    drawText(LM, hy, candName, 9, 2, COL.navy);
    const rightMeta = [candTitle, C_.email].filter(Boolean).join('  \u0003  ');
    const normRight = normalize(rightMeta);
    if (normRight) {
      const rw = strWidth(normRight, 8, 1);
      drawText(LM + Wd - rw, hy, normRight, 8, 1, COL.muted);
    }
    drawLine(LM, hy - 6, LM + Wd, hy - 6, COL.hair, 0.55);
    y = TOP_NEXT;
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < BOT) newPage();
  };

  const drawParagraph = (
    raw: string,
    opts: {
      x?: number;
      maxW?: number;
      sz?: number;
      f?: FontId;
      rgb?: string;
      lead?: number;
      gap?: number;
      bullet?: boolean;
      bulletColor?: string;
      indent?: number;
    } = {}
  ) => {
    const x = opts.x ?? LM;
    const indent = opts.indent ?? 0;
    const sz = opts.sz ?? 9;
    const f = opts.f ?? 1;
    const rgb = opts.rgb ?? COL.body;
    const lead = opts.lead ?? sz * 1.4;
    const maxW = (opts.maxW ?? Wd) - indent;
    const lines = wrap(raw, maxW, sz, f);
    if (!lines.length) return;
    lines.forEach((line, i) => {
      if (y - lead * 0.4 < BOT) newPage();
      if (opts.bullet && i === 0) {
        drawText(x, y, '\u0001', sz + 0.5, 2, opts.bulletColor ?? COL.accent);
      }
      drawText(x + indent, y, line, sz, f, rgb);
      y -= lead;
    });
    if (opts.gap) y -= opts.gap;
  };

  const sectionHeader = (title: string, firstSpace = 11) => {
    // Never orphan a section header at the bottom of a page
    ensureSpace(firstSpace + 48);
    if (y < TOP_P1 - 24) y -= firstSpace;
    const norm = normalize(title.toUpperCase());
    drawRoundRect(LM, y - 1.3, 3.2, 9.6, 1.4, COL.accent);
    drawText(LM + 8, y, norm, 9.2, 2, COL.navy, 0.85);
    const lineY = y - 5;
    drawLine(LM, lineY, LM + 58, lineY, COL.accent, 1.35);
    drawLine(LM + 58, lineY, LM + Wd, lineY, COL.rule, 0.6);
    y = lineY - 12;
  };

  const renderLinkRow = (
    items: Array<{ text: string; uri?: string; rgb?: string }>,
    sz: number,
    f: FontId,
    lead: number,
    sep = '  \u0003  '
  ) => {
    if (!items.length) return;
    const sepW = strWidth(sep, sz, 1);
    let x = LM;
    items.forEach((item, idx) => {
      const txt = normalize(item.text);
      if (!txt) return;
      const tw = strWidth(txt, sz, f);
      if (x > LM && x + sepW + tw > LM + Wd) {
        y -= lead;
        x = LM;
      }
      if (x > LM) {
        drawText(x, y, sep, sz, 1, COL.subtle);
        x += sepW;
      }
      drawText(x, y, txt, sz, f, item.rgb ?? (item.uri ? COL.navySoft : COL.muted));
      if (item.uri) addLink(x, y, tw, sz, item.uri);
      x += tw;
    });
    y -= lead;
  };

  const inc = D.resumeConfig?.include_sections || {};
  const show = (k: string) => inc[k] !== false;

  // ===== EXECUTIVE MASTHEAD HEADER (subtle tinted band drawn first so text sits cleanly on top) =====
  const contactItems: Array<{ text: string; uri?: string; rgb?: string }> = [];
  if (C_.email) contactItems.push({ text: C_.email, uri: `mailto:${C_.email}`, rgb: COL.body });
  if (C_.phone) {
    const telClean = C_.phone.replace(/[^+\d]/g, '');
    contactItems.push({ text: C_.phone, uri: telClean ? `tel:${telClean}` : undefined, rgb: COL.body });
  }
  const loc = C_.location || D.profile?.location;
  if (loc) contactItems.push({ text: loc, rgb: COL.muted });

  const socialItems = D.socialLinks
    .filter((s) => s.url)
    .map((s) => {
      const display = cleanUrlLabel(s.label || s.url);
      return {
        text: display.length > 44 && s.platform ? s.platform : display,
        uri: s.url,
        rgb: COL.accent,
      };
    });

  // Compute executive right-aligned stat badges
  const expYearsVal = D.experience.length ? yrs(D.experience) : 0;
  const statBadges: Array<{ val: string; lbl: string }> = [];
  if (expYearsVal > 0) statBadges.push({ val: `${expYearsVal}+ yrs`, lbl: 'Experience' });
  if (D.profile?.projectsCompleted && D.profile.projectsCompleted > 0) {
    statBadges.push({ val: `${D.profile.projectsCompleted}+`, lbl: 'Projects' });
  }
  const statsTotalW = statBadges.length ? statBadges.length * 68 + (statBadges.length - 1) * 8 : 0;
  const headerNameMaxW = Wd - (statsTotalW ? statsTotalW + 18 : 0);

  const countLinkRows = (items: Array<{ text: string }>, sz: number, f: FontId, sep = '  \u0003  '): number => {
    if (!items.length) return 0;
    const sepW = strWidth(sep, sz, 1);
    let x = LM;
    let rows = 1;
    items.forEach((item) => {
      const txt = normalize(item.text);
      if (!txt) return;
      const tw = strWidth(txt, sz, f);
      if (x > LM && x + sepW + tw > LM + Wd) {
        rows++;
        x = LM;
      }
      if (x > LM) x += sepW;
      x += tw;
    });
    return rows;
  };

  const nameLines = wrap(candName, headerNameMaxW, 22, 2);
  const titleLines = candTitle ? wrap(candTitle, headerNameMaxW, 10.6, 2) : [];
  const contactRows = countLinkRows(contactItems, 8.6, 1);
  const socialRows = countLinkRows(socialItems, 8.2, 1);
  const noteLines = D.resumeConfig?.header_note ? wrap(D.resumeConfig.header_note, Wd, 8.1, 3) : [];
  const headerEstH =
    31 +
    nameLines.length * 24 +
    titleLines.length * 14.5 +
    2 +
    contactRows * 13 +
    socialRows * 12.2 +
    (noteLines.length ? (noteLines.length - 1) * 11 + 12 : 0) +
    (noteLines.length ? 0 : 1);

  // Tinted masthead backdrop + dual-tone top accent bar
  const bandBottomY = PH - headerEstH;
  drawRect(0, bandBottomY, PW, headerEstH, COL.headerBg);
  drawRect(0, PH - 6.5, PW, 6.5, COL.navy);
  drawRect(0, PH - 6.5, 168, 6.5, COL.accent);

  y = PH - 31;
  const nameStartY = y;
  nameLines.forEach((ln) => {
    drawText(LM, y, ln, 22, 2, COL.ink);
    y -= 24;
  });

  if (titleLines.length) {
    titleLines.forEach((ln) => {
      drawText(LM, y, ln, 10.6, 2, COL.accent, 0.25);
      y -= 14.5;
    });
  }

  // Right-aligned executive stat cards aligned with name/title block
  if (statBadges.length) {
    let sx = LM + Wd - statsTotalW;
    const cardH = 35;
    const cardY = nameStartY - 20;
    statBadges.forEach((st) => {
      drawRoundRect(sx, cardY, 68, cardH, 4, '1 1 1', COL.tintLine, 0.55);
      drawRoundRect(sx, cardY + cardH - 2.4, 68, 2.4, 1, COL.accent);
      const vw = strWidth(st.val, 11, 2);
      const lw = strWidth(st.lbl, 6.8, 1);
      drawText(sx + (68 - vw) / 2, cardY + 18, st.val, 11, 2, COL.navy);
      drawText(sx + (68 - lw) / 2, cardY + 7.5, st.lbl, 6.8, 1, COL.muted);
      sx += 76;
    });
  }

  y -= 2;
  renderLinkRow(contactItems, 8.6, 1, 13);
  if (socialItems.length) {
    renderLinkRow(socialItems, 8.2, 1, 12.2);
  }
  if (D.resumeConfig?.header_note) {
    drawParagraph(D.resumeConfig.header_note, { sz: 8.1, f: 3, rgb: COL.muted, lead: 11, gap: 0 });
  }

  // Crisp bottom edge of masthead
  drawLine(0, bandBottomY, PW, bandBottomY, COL.rule, 0.65);
  drawLine(LM, bandBottomY, LM + 92, bandBottomY, COL.navy, 1.8);
  y = bandBottomY - 18;

  // ===== SUMMARY =====
  if (show('summary') && D.intro) {
    sectionHeader('Professional Summary', 8);
    drawParagraph(D.intro, { sz: 8.95, f: 1, rgb: COL.body, lead: 13.3, gap: 3 });
  }

  // ===== TECHNICAL SKILLS =====
  const skillEntries = Object.entries(D.skills || {}).filter(([, list]) => Array.isArray(list) && list.length);
  if (show('skills') && skillEntries.length) {
    sectionHeader('Technical Skills', 12);
    const labelColW = 128;
    const valX = LM + labelColW + 14;
    const valW = Wd - labelColW - 22;
    skillEntries.forEach(([group, items], idx) => {
      const kLines = wrap(`${group}`, labelColW - 6, 8.4, 2);
      const vLines = wrap(items.join(', '), valW, 8.4, 1);
      const rowLines = Math.max(kLines.length, vLines.length);
      const lead = 11.9;
      const padV = 4.2;
      const rowH = rowLines * lead + padV * 2 - 2.5;
      ensureSpace(rowH + 3);
      const boxY = y - rowH + 8.5;
      if (idx % 2 === 0) {
        drawRoundRect(LM, boxY, Wd, rowH, 2.5, COL.zebra);
      }
      const textTopY = boxY + rowH - padV - 6.6;
      kLines.forEach((l, i) => drawText(LM + 6, textTopY - i * lead, l, 8.4, 2, COL.navy));
      vLines.forEach((l, i) => drawText(valX, textTopY - i * lead, l, 8.4, 1, COL.body));
      y = boxY - 8.5 - (idx < skillEntries.length - 1 ? 1.8 : 0);
    });
    y += 5;
  }

  // ===== WORK EXPERIENCE =====
  if (show('experience') && D.experience.length) {
    sectionHeader('Work Experience', 13);
    D.experience.forEach((e, expIdx) => {
      const dateStr = normalize(`${fmt(e.from)} \u0002 ${fmt(e.to)} \u0003 ${dur(e)}`);
      const pillW = strWidth(dateStr, 7.6, 2) + 12;
      const roleMaxW = Wd - pillW - 14;
      const roleHeader = normalize(`${e.role}${e.company ? `  \u0003  ${e.company}` : ''}`);
      const roleLines = wrap(roleHeader, Math.max(180, roleMaxW), 10, 2);
      const firstBulletEst = e.roles[0] ? wrap(e.roles[0], Wd - 16, 8.8, 1).length * 12.6 : 0;
      ensureSpace(roleLines.length * 13.5 + firstBulletEst + 14);

      if (roleLines.length === 1 && e.company) {
        const rolePart = normalize(e.role);
        const sepPart = '  \u0003  ';
        const compPart = normalize(e.company);
        drawText(LM, y, rolePart, 10, 2, COL.ink);
        const rw = strWidth(rolePart, 10, 2);
        drawText(LM + rw, y, sepPart, 9.8, 1, COL.subtle);
        const sw = strWidth(sepPart, 9.8, 1);
        drawText(LM + rw + sw, y, compPart, 9.6, 2, COL.accent);
      } else {
        roleLines.forEach((l, i) => drawText(LM, y - i * 13, l, 10, 2, COL.ink));
      }
      drawPill(LM + Wd - pillW, y + 0.5, dateStr, { sz: 7.6, fg: COL.navy, bg: COL.pillBg, border: COL.pillLine, padX: 6, padY: 2.6 });
      y -= roleLines.length * 13 + 4;

      e.roles.forEach((pt) => {
        drawParagraph(pt, { sz: 8.8, f: 1, rgb: COL.body, lead: 12.6, gap: 1.5, bullet: true, bulletColor: COL.accent, indent: 12 });
      });

      if (e.skills.length) {
        y -= 1.5;
        const lbl = 'TECH STACK: ';
        const lblW = strWidth(lbl, 7.6, 2);
        ensureSpace(14);
        drawText(LM + 12, y, lbl, 7.6, 2, COL.accent);
        const techLines = wrap(e.skills.join(', '), Wd - 12 - lblW, 8, 3);
        techLines.forEach((tl, i) => {
          if (i > 0 && y - 10 < BOT) newPage();
          drawText(i === 0 ? LM + 12 + lblW : LM + 12, y, tl, 8, 3, COL.muted);
          y -= 11;
        });
        y -= expIdx < D.experience.length - 1 ? 8 : 2;
      } else if (expIdx < D.experience.length - 1) {
        y -= 7;
      }
      if (expIdx < D.experience.length - 1) {
        drawLine(LM, y + 4.5, LM + Wd, y + 4.5, COL.hair, 0.45);
        y -= 5;
      }
    });
  }

  // ===== PROJECTS (Work Experience Project Pods only — no hobby projects) =====
  const resumeWorkProjects = D.workProjects || [];
  if (show('projects') && resumeWorkProjects.length) {
    sectionHeader('Projects', 13);
    resumeWorkProjects.forEach((wp, wpIdx) => {
      const overviewItems = Array.isArray(wp.overview)
        ? wp.overview.filter((item) => item && item.key && item.value)
        : [];
      const hasVersionInOverview = overviewItems.some((item) => /version/i.test(item.key));

      const showVersionInTag = Boolean(wp.version && !hasVersionInOverview && wp.version.length <= 22);
      const statusText = wp.status ? normalize(wp.status.toUpperCase()) : '';
      const verText = showVersionInTag ? normalize(`v${wp.version.replace(/^v/i, '')}`) : '';
      const statusPillW = statusText ? strWidth(statusText, 6.9, 2) + 12 : 0;
      const verPillW = verText ? strWidth(verText, 7.1, 2) + 11 : 0;
      const rightAreaW = statusPillW + verPillW + (statusPillW && verPillW ? 5 : 0);
      const leftMaxW = Wd - 24 - (rightAreaW ? rightAreaW + 14 : 0);

      const titleLines = wrap(wp.name, Math.max(150, leftMaxW), 9.9, 2);
      const roleStr = wp.role ? `${wp.role}${wp.company ? `  \u0003  ${wp.company}` : ''}` : wp.company || '';
      const roleLines = roleStr ? wrap(roleStr, Math.max(150, leftMaxW), 8.1, 3) : [];
      const barPadTop = 7.5;
      const barPadBot = 6.5;
      const barH = barPadTop + titleLines.length * 12.2 + (roleLines.length ? roleLines.length * 10.6 + 1.5 : 0) + barPadBot;

      ensureSpace(barH + 42);

      // Rounded tinted project header card with crisp deep navy left accent bar
      const barBottomY = y - barH + 8;
      drawRoundRect(LM, barBottomY, Wd, barH, 3.5, COL.tint, COL.tintLine, 0.5);
      drawRoundRect(LM, barBottomY, 3.5, barH, 1.5, COL.navy);

      let ty = y + 8 - barPadTop - 8.4;
      titleLines.forEach((l) => {
        drawText(LM + 11, ty, l, 9.9, 2, COL.ink);
        ty -= 12.2;
      });
      if (roleLines.length) {
        ty -= 1.5;
        roleLines.forEach((l) => {
          drawText(LM + 11, ty, l, 8.1, 3, COL.muted);
          ty -= 10.6;
        });
      }

      // Right-aligned crisp rounded status & version pills
      let px = LM + Wd - 9;
      const pillBaseY = barBottomY + barH / 2 - 2.4;
      if (statusText) {
        const statusIsActive = /running|active/i.test(wp.status || '');
        px -= statusPillW;
        drawPill(px, pillBaseY, statusText, {
          sz: 6.9,
          fg: statusIsActive ? COL.ok : COL.navy,
          bg: statusIsActive ? COL.okBg : '1 1 1',
          border: statusIsActive ? COL.okLine : COL.pillLine,
          padX: 6,
          padY: 2.5,
        });
        px -= 5;
      }
      if (verText) {
        px -= verPillW;
        drawPill(px, pillBaseY, verText, {
          sz: 7.1,
          fg: COL.accent,
          bg: '1 1 1',
          border: COL.pillLine,
          padX: 5.5,
          padY: 2.4,
        });
      }

      y = barBottomY - 11;

      if (wp.version && !hasVersionInOverview && !showVersionInTag && overviewItems.length) {
        drawParagraph(`Versions: ${wp.version}`, { sz: 8.2, f: 3, rgb: COL.muted, lead: 11.4, gap: 4, indent: 11 });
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

        const keyColW = 138;
        const valX = LM + 11 + keyColW + 10;
        const valW = Wd - 11 - keyColW - 16;

        groups.forEach((grp) => {
          const firstRow = grp.rows[0];
          const firstRowH = firstRow
            ? Math.max(
                wrap(`${firstRow.key}:`, keyColW, 8, 2).length,
                wrap(firstRow.value, valW, 8.2, 1).length
              ) * 11
            : 12;
          ensureSpace(15 + firstRowH + 6);
          drawRoundRect(LM + 11, y + 0.5, 4, 4, 1, COL.accent);
          drawText(LM + 19, y, normalize(grp.name.toUpperCase()), 7.5, 2, COL.navySoft, 0.55);
          drawLine(LM + 11, y - 3.5, LM + Wd, y - 3.5, COL.hair, 0.45);
          y -= 11.5;

          grp.rows.forEach((row, rIdx) => {
            const kLines = wrap(`${row.key}:`, keyColW, 8, 2);
            const vLines = wrap(row.value, valW, 8.2, 1);
            const lineCnt = Math.max(kLines.length, vLines.length);
            const lead = 11.2;
            const rh = lineCnt * lead + 2.4;
            ensureSpace(rh + 2);
            if (rIdx % 2 === 1) {
              drawRoundRect(LM + 10, y - rh + 8.5, Wd - 10, rh, 1.5, COL.zebra);
            }
            const sy = y;
            kLines.forEach((l, i) => drawText(LM + 13, sy - i * lead, l, 8, 2, COL.muted));
            vLines.forEach((l, i) => drawText(valX, sy - i * lead, l, 8.2, 1, COL.body));
            y -= rh;
          });
          y -= 4.5;
        });
      } else if (wp.version) {
        drawParagraph(`Versions: ${wp.version}`, { sz: 8.2, f: 1, rgb: COL.muted, lead: 11.4, gap: 3, indent: 11 });
      }

      if (wp.points.length) {
        ensureSpace(28);
        if (overviewItems.length) {
          drawRoundRect(LM + 11, y + 0.5, 4, 4, 1, COL.accent);
          drawText(LM + 19, y, 'KEY HIGHLIGHTS', 7.5, 2, COL.navySoft, 0.55);
          drawLine(LM + 11, y - 3.5, LM + Wd, y - 3.5, COL.hair, 0.45);
          y -= 12;
        }
        wp.points.forEach((pt) => {
          drawParagraph(pt, {
            x: LM + 11,
            maxW: Wd - 11,
            sz: 8.6,
            f: 1,
            rgb: COL.body,
            lead: 12.2,
            gap: 1.4,
            bullet: true,
            bulletColor: COL.accent,
            indent: 11,
          });
        });
      }

      y -= wpIdx < resumeWorkProjects.length - 1 ? 11 : 4;
    });
  }

  // ===== EDUCATION =====
  if (show('education') && D.education.length) {
    sectionHeader('Education', 12);
    D.education.forEach((e, idx) => {
      const yearStr = normalize(e.yop || '');
      const yearPillW = yearStr ? strWidth(yearStr, 7.6, 2) + 12 : 0;
      const lvlLines = wrap(e.level, Math.max(180, Wd - yearPillW - 14), 9.4, 2);
      const hasMarks = Boolean(e.marks && e.marks.trim() && e.marks.trim() !== '-');
      ensureSpace(lvlLines.length * 12.4 + 18);
      lvlLines.forEach((l, i) => drawText(LM, y - i * 12.2, l, 9.4, 2, COL.ink));
      if (yearStr) {
        drawPill(LM + Wd - yearPillW, y + 0.4, yearStr, { sz: 7.6, fg: COL.navy, bg: COL.pillBg, border: COL.pillLine, padX: 6, padY: 2.3 });
      }
      y -= lvlLines.length * 12.2 + 1.5;

      const marksStr = hasMarks ? normalize(`Score: ${e.marks}`) : '';
      const marksW = marksStr ? strWidth(marksStr, 8.1, 2) : 0;
      const instLines = wrap(e.institute, Math.max(180, Wd - (marksW ? marksW + 12 : 0)), 8.6, 1);
      instLines.forEach((l, i) => drawText(LM, y - i * 11.6, l, 8.6, 1, COL.muted));
      if (marksStr) drawText(LM + Wd - marksW, y, marksStr, 8.1, 2, COL.accent);
      y -= instLines.length * 11.6 + (idx < D.education.length - 1 ? 5 : 2);
      if (idx < D.education.length - 1) {
        drawLine(LM, y + 2.5, LM + Wd, y + 2.5, COL.hair, 0.35);
        y -= 4;
      }
    });
  }

  // ===== CERTIFICATIONS =====
  if (show('certifications') && D.certs.length) {
    sectionHeader('Certifications', 12);
    D.certs.forEach((c, idx) => {
      const periodStr = normalize(c.to ? `${fmt(c.from)} \u0002 ${fmt(c.to)}` : `Issued ${fmt(c.from)} \u0003 No expiry`);
      const periodPillW = strWidth(periodStr, 7.5, 2) + 12;
      const nameLines = wrap(c.name, Math.max(180, Wd - periodPillW - 14), 9.2, 2);
      ensureSpace(nameLines.length * 12.2 + 18);
      nameLines.forEach((l, i) => drawText(LM, y - i * 12, l, 9.2, 2, COL.ink));
      drawPill(LM + Wd - periodPillW, y + 0.4, periodStr, { sz: 7.5, fg: COL.navy, bg: COL.pillBg, border: COL.pillLine, padX: 6, padY: 2.3 });
      y -= nameLines.length * 12 + 1.5;

      const credHref = safeHref(c.url);
      const verifyLabel = credHref ? 'Verify Credential ->' : '';
      const verifyW = verifyLabel ? strWidth(verifyLabel, 7.8, 2) : 0;
      const issuerLines = wrap(c.issuer, Math.max(180, Wd - (verifyW ? verifyW + 12 : 0)), 8.5, 1);
      issuerLines.forEach((l, i) => drawText(LM, y - i * 11.4, l, 8.5, 1, COL.muted));
      if (credHref && verifyLabel) {
        drawText(LM + Wd - verifyW, y, verifyLabel, 7.8, 2, COL.accent);
        addLink(LM + Wd - verifyW, y, verifyW, 7.8, credHref);
      }
      y -= issuerLines.length * 11.4 + (idx < D.certs.length - 1 ? 5 : 2);
      if (idx < D.certs.length - 1) {
        drawLine(LM, y + 2.5, LM + Wd, y + 2.5, COL.hair, 0.35);
        y -= 4;
      }
    });
  }

  // ===== ACHIEVEMENTS =====
  if (show('achievements') && D.achievements.length) {
    sectionHeader('Achievements', 12);
    D.achievements.forEach((a, idx) => {
      const compStr = a.completions && a.completions.trim() ? normalize(a.completions.trim()) : '';
      const proofHref = safeHref(a.url);
      const proofLabel = proofHref ? 'View Proof ->' : '';
      const compPillW = compStr ? strWidth(compStr, 7.1, 2) + 10 : 0;
      const proofW = proofLabel ? strWidth(proofLabel, 7.8, 2) : 0;
      const rightW = compPillW + proofW + (compPillW && proofW ? 7 : 0);
      const titleMaxW = Wd - 12 - (rightW ? rightW + 12 : 0);
      const tLines = wrap(a.title, Math.max(160, titleMaxW), 9, 2);
      ensureSpace(tLines.length * 12 + 16);
      drawText(LM, y, '\u0001', 9.5, 2, COL.accent);
      tLines.forEach((l, i) => drawText(LM + 12, y - i * 12, l, 9, 2, COL.ink));
      let ax = LM + Wd;
      if (proofHref && proofLabel) {
        ax -= proofW;
        drawText(ax, y, proofLabel, 7.8, 2, COL.accent);
        addLink(ax, y, proofW, 7.8, proofHref);
        ax -= 7;
      }
      if (compStr) {
        ax -= compPillW;
        drawPill(ax, y + 0.4, compStr, { sz: 7.1, fg: COL.ok, bg: COL.okBg, border: COL.okLine, padX: 5, padY: 2 });
      }
      y -= tLines.length * 12 + 1;
      if (a.desc) {
        drawParagraph(a.desc, { sz: 8.6, f: 1, rgb: COL.body, lead: 12.1, gap: idx < D.achievements.length - 1 ? 5 : 2, indent: 12 });
      }
    });
  }

  // ===== RUNNING FOOTER ON EVERY PAGE =====
  const totalPages = pages.length;
  const footerLeft = normalize(D.resumeConfig?.ats_footer || `${candName}${candTitle ? ` \u0003 ${candTitle}` : ''}`);
  pages.forEach((pg, pIdx) => {
    pg.ops.push(`q ${COL.rule} RG 0.45 w ${r2(LM)} 36.00 m ${r2(LM + Wd)} 36.00 l S Q`);
    if (footerLeft) {
      const fText = wrap(footerLeft, Wd - 84, 7.4, 1)[0] || '';
      pg.ops.push(`q ${COL.subtle} rg BT /F1 7.4 Tf ${r2(LM)} 24.50 Td (${escPdf(fText)}) Tj ET Q`);
    }
    const pageLbl = `Page ${pIdx + 1} of ${totalPages}`;
    const pw = strWidth(pageLbl, 7.4, 2);
    pg.ops.push(`q ${COL.subtle} rg BT /F2 7.4 Tf ${r2(LM + Wd - pw)} 24.50 Td (${escPdf(pageLbl)}) Tj ET Q`);
  });

  // ===== ASSEMBLE PDF 1.4 OBJECTS =====
  const o: string[] = [];
  const add = (s: string) => {
    o.push(s);
    return o.length;
  };
  add(''); // 1: Catalog (filled below)
  add(''); // 2: Pages (filled below)
  const f1 = add('<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>');
  const f2 = add('<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>');
  const f3 = add('<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Oblique/Encoding/WinAnsiEncoding>>');
  const f4 = add('<</Type/Font/Subtype/Type1/BaseFont/Helvetica-BoldOblique/Encoding/WinAnsiEncoding>>');
  const infoId = add(
    `<</Title(${escPdf(normalize(`${candName} - Resume`))})/Author(${escPdf(candName)})/Subject(${escPdf(
      candTitle || 'Curriculum Vitae'
    )})/Creator(Portfolio ATS Resume Generator)>>`
  );

  const kids: string[] = [];
  pages.forEach((pg) => {
    const annotIds: number[] = [];
    pg.links.forEach((lnk) => {
      const id = add(
        `<</Type/Annot/Subtype/Link/Rect[${lnk.rect.join(' ')}]/Border[0 0 0]/A<</S/URI/URI(${escUri(lnk.uri)})>>>>`
      );
      annotIds.push(id);
    });
    const stream = pg.ops.join('\n');
    const contentId = add(`<</Length ${stream.length}>>\nstream\n${stream}\nendstream`);
    const annotsEntry = annotIds.length ? `/Annots[${annotIds.map((id) => `${id} 0 R`).join(' ')}]` : '';
    const pageId = add(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PW} ${PH}]/Resources<</Font<</F1 ${f1} 0 R/F2 ${f2} 0 R/F3 ${f3} 0 R/F4 ${f4} 0 R>>>>${annotsEntry}/Contents ${contentId} 0 R>>`
    );
    kids.push(`${pageId} 0 R`);
  });

  o[0] = '<</Type/Catalog/Pages 2 0 R>>';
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
    `trailer\n<</Size ${o.length + 1}/Root 1 0 R/Info ${infoId} 0 R>>\nstartxref\n${xr}\n%%EOF`;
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
