import { Router } from 'express';
import { config } from '../config.js';
import { getPublicSupabaseConfig, getSupabaseAdmin, isSupabaseConfigured } from '../supabase.js';

export const publicRouter = Router();

export interface PublicWebsiteConfigDto {
  site_title: string;
  site_description: string;
  brand_prompt_text: string;
  hero_status_label: string;
  contact_subtitle: string;
  footer_text: string;
  default_theme: 'dark' | 'light';
}

export interface PublicResumeConfigDto {
  filename_prefix: string;
  include_sections: Record<string, boolean>;
  header_note: string;
  ats_footer: string;
}

export function toPublicWebsiteConfig(row: Record<string, unknown> | null | undefined): PublicWebsiteConfigDto | null {
  if (!row) return null;
  const theme = row.default_theme === 'light' ? 'light' : 'dark';
  return {
    site_title: String(row.site_title || ''),
    site_description: String(row.site_description || ''),
    brand_prompt_text: String(row.brand_prompt_text || ''),
    hero_status_label: String(row.hero_status_label || ''),
    contact_subtitle: String(row.contact_subtitle || ''),
    footer_text: String(row.footer_text || ''),
    default_theme: theme,
  };
}

export function toPublicResumeConfig(row: Record<string, unknown> | null | undefined): PublicResumeConfigDto | null {
  if (!row) return null;
  const rawInc = row.include_sections;
  const includeSections: Record<string, boolean> = {};
  if (rawInc && typeof rawInc === 'object' && !Array.isArray(rawInc)) {
    for (const [k, v] of Object.entries(rawInc as Record<string, unknown>)) {
      includeSections[k] = Boolean(v);
    }
  }
  return {
    filename_prefix: String(row.filename_prefix || ''),
    include_sections: includeSections,
    header_note: String(row.header_note || ''),
    ats_footer: String(row.ats_footer || ''),
  };
}

// Public liveness check — intentionally excludes env var names, integration flags, and internal diagnostics.
publicRouter.get('/health', (_req, res) => {
  res.json({
    ok: true,
    status: 'healthy',
    timestamp: new Date().toISOString(),
  });
});

publicRouter.get('/public-config', async (_req, res) => {
  const supabasePublic = getPublicSupabaseConfig();
  let siteName = config.defaultSiteName;

  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseAdmin();
      const { data: siteCfg } = await supabase
        .from('website_configs')
        .select('site_title')
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (siteCfg?.site_title) siteName = siteCfg.site_title;
    } catch {
      // Non-fatal fallback to default site name
    }
  }

  res.json({
    supabase: supabasePublic,
    siteName,
    otpResendCooldownSeconds: config.otpResendCooldownSeconds,
  });
});

publicRouter.get('/portfolio', async (_req, res) => {
  const requestId = String(res.locals.requestId || 'unknown');
  if (!isSupabaseConfigured()) {
    return res.status(503).json({
      configured: false,
      error: 'Portfolio service is temporarily unavailable.',
    });
  }

  try {
    const supabase = getSupabaseAdmin();

    const [
      profileRes,
      summaryRes,
      expRes,
      respRes,
      expSkillsRes,
      eduRes,
      certsRes,
      skillCatsRes,
      skillsRes,
      achRes,
      projRes,
      projTechRes,
      projLinksRes,
      contactRes,
      socialRes,
      resumeCfgRes,
      siteCfgRes,
      workProjRes,
    ] = await Promise.all([
      supabase
        .from('personal_profiles')
        .select('full_name, headline, location, projects_completed_count, availability_status')
        .eq('is_published', true)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from('professional_summaries')
        .select('summary_text')
        .eq('is_published', true)
        .order('sort_order', { ascending: true })
        .limit(1)
        .maybeSingle(),
      supabase
        .from('work_experiences')
        .select('id, company, role, start_date, end_date')
        .eq('is_published', true)
        .order('sort_order', { ascending: true })
        .order('start_date', { ascending: false }),
      supabase
        .from('experience_responsibilities')
        .select('experience_id, description')
        .order('sort_order', { ascending: true }),
      supabase
        .from('experience_skills')
        .select('experience_id, skill_name')
        .order('sort_order', { ascending: true }),
      supabase
        .from('education_records')
        .select('id, level, institute, year_of_passing, marks')
        .eq('is_published', true)
        .order('sort_order', { ascending: true }),
      supabase
        .from('certifications')
        .select('id, name, issuer, valid_from, valid_to, credential_url')
        .eq('is_published', true)
        .order('sort_order', { ascending: true }),
      supabase
        .from('skill_categories')
        .select('id, name')
        .eq('is_published', true)
        .order('sort_order', { ascending: true }),
      supabase
        .from('skills')
        .select('category_id, name')
        .eq('is_published', true)
        .order('sort_order', { ascending: true }),
      supabase
        .from('achievements')
        .select('id, title, completions, description, image_url, proof_url')
        .eq('is_published', true)
        .order('sort_order', { ascending: true }),
      supabase
        .from('projects')
        .select('id, title, description, image_url, status_label')
        .eq('is_published', true)
        .order('sort_order', { ascending: true }),
      supabase
        .from('project_technologies')
        .select('project_id, name')
        .order('sort_order', { ascending: true }),
      supabase
        .from('project_links')
        .select('project_id, label, url')
        .order('sort_order', { ascending: true }),
      supabase
        .from('contact_info')
        .select('email, phone, location, whatsapp_url, instagram_url')
        .eq('is_published', true)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from('social_links')
        .select('id, platform, label, url')
        .eq('is_published', true)
        .order('sort_order', { ascending: true }),
      supabase
        .from('resume_configs')
        .select('filename_prefix, include_sections, header_note, ats_footer')
        .eq('is_active', true)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from('website_configs')
        .select('site_title, site_description, brand_prompt_text, hero_status_label, contact_subtitle, footer_text, default_theme')
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from('work_experience_projects')
        .select('id, experience_id, name, version, status, overview_items, description_points')
        .eq('is_published', true)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: false }),
    ]);

    const errors = [
      profileRes.error,
      summaryRes.error,
      expRes.error,
      respRes.error,
      expSkillsRes.error,
      eduRes.error,
      certsRes.error,
      skillCatsRes.error,
      skillsRes.error,
      achRes.error,
      projRes.error,
      projTechRes.error,
      projLinksRes.error,
      contactRes.error,
      socialRes.error,
      resumeCfgRes.error,
      siteCfgRes.error,
    ].filter(Boolean);

    if (errors.length > 0) {
      console.error(`[${requestId}] GET /api/portfolio query error:`, errors[0]!.message);
      return res.status(500).json({
        configured: true,
        error: 'Unable to load portfolio data right now.',
      });
    }

    const respByExp = new Map<string, string[]>();
    for (const r of respRes.data || []) {
      const list = respByExp.get(r.experience_id) || [];
      list.push(r.description);
      respByExp.set(r.experience_id, list);
    }

    const skillsByExp = new Map<string, string[]>();
    for (const s of expSkillsRes.data || []) {
      const list = skillsByExp.get(s.experience_id) || [];
      list.push(s.skill_name);
      skillsByExp.set(s.experience_id, list);
    }

    const experience = (expRes.data || []).map((e) => ({
      id: e.id,
      company: e.company,
      role: e.role,
      from: e.start_date,
      to: e.end_date,
      roles: respByExp.get(e.id) || [],
      skills: skillsByExp.get(e.id) || [],
    }));
    const expById = new Map(experience.map((e) => [e.id, e]));
    const workProjRows = workProjRes.error ? [] : workProjRes.data || [];

    const skillsByCategory: Record<string, string[]> = {};
    const skillsMap = new Map<string, string[]>();
    for (const sk of skillsRes.data || []) {
      const list = skillsMap.get(sk.category_id) || [];
      list.push(sk.name);
      skillsMap.set(sk.category_id, list);
    }
    for (const cat of skillCatsRes.data || []) {
      skillsByCategory[cat.name] = skillsMap.get(cat.id) || [];
    }

    const techByProject = new Map<string, string[]>();
    for (const t of projTechRes.data || []) {
      const list = techByProject.get(t.project_id) || [];
      list.push(t.name);
      techByProject.set(t.project_id, list);
    }

    const linksByProject = new Map<string, Array<{ label: string; url: string }>>();
    for (const l of projLinksRes.data || []) {
      const list = linksByProject.get(l.project_id) || [];
      list.push({ label: l.label, url: l.url });
      linksByProject.set(l.project_id, list);
    }

    const projects = (projRes.data || []).map((p) => ({
      id: p.id,
      title: p.title,
      desc: p.description,
      img: p.image_url || '',
      statusLabel: p.status_label || 'Running',
      tech: techByProject.get(p.id) || [],
      urls: linksByProject.get(p.id) || [],
    }));

    const contactRow = contactRes.data;
    const socialRows = socialRes.data || [];

    return res.json({
      configured: true,
      profile: profileRes.data
        ? {
            name: profileRes.data.full_name,
            title: profileRes.data.headline,
            location: profileRes.data.location || contactRow?.location || '',
            projectsCompleted: profileRes.data.projects_completed_count,
            availabilityStatus: profileRes.data.availability_status,
          }
        : null,
      intro: summaryRes.data?.summary_text || '',
      experience,
      workProjects: workProjRows.map((wp) => {
        const linked = wp.experience_id ? expById.get(wp.experience_id) : undefined;
        return {
          id: wp.id,
          experienceId: wp.experience_id || null,
          role: linked ? linked.role : '',
          company: linked ? linked.company : '',
          name: wp.name,
          version: wp.version || '',
          status: wp.status || 'Running',
          overview: Array.isArray(wp.overview_items)
            ? wp.overview_items
                .map((item: unknown) => {
                  const rec = item && typeof item === 'object' ? (item as { group?: unknown; key?: unknown; value?: unknown }) : null;
                  const rawGroup = typeof rec?.group === 'string' ? rec.group.trim().replace(/:+$/, '') : '';
                  const group = rawGroup || 'Overview';
                  const key = typeof rec?.key === 'string' ? rec.key.trim() : '';
                  const value = typeof rec?.value === 'string' ? rec.value.trim() : '';
                  return key && value ? { group, key, value } : null;
                })
                .filter((x: { group: string; key: string; value: string } | null): x is { group: string; key: string; value: string } => Boolean(x))
            : [],
          points: Array.isArray(wp.description_points)
            ? wp.description_points.map((pt: unknown) => String(pt || '').trim()).filter(Boolean)
            : [],
        };
      }),
      education: (eduRes.data || []).map((ed) => ({
        id: ed.id,
        level: ed.level,
        institute: ed.institute,
        yop: ed.year_of_passing,
        marks: ed.marks || '-',
      })),
      certs: (certsRes.data || []).map((c) => ({
        id: c.id,
        name: c.name,
        issuer: c.issuer,
        from: c.valid_from,
        to: c.valid_to,
        url: c.credential_url || '',
      })),
      skills: skillsByCategory,
      achievements: (achRes.data || []).map((a) => ({
        id: a.id,
        title: a.title,
        completions: typeof a.completions === 'string' && a.completions.trim() ? a.completions.trim() : '1/1',
        desc: a.description,
        img: a.image_url || '',
        url: a.proof_url || '',
      })),
      projects,
      contact: contactRow
        ? {
            email: contactRow.email,
            phone: contactRow.phone || '',
            location: contactRow.location || '',
            whatsappUrl: contactRow.whatsapp_url || '',
            instagramUrl: contactRow.instagram_url || '',
          }
        : {
            email: '',
            phone: '',
            location: '',
            whatsappUrl: '',
            instagramUrl: '',
          },
      socialLinks: socialRows.map((s) => ({
        id: s.id,
        platform: s.platform,
        label: s.label,
        url: s.url,
      })),
      resumeConfig: toPublicResumeConfig(resumeCfgRes.data as Record<string, unknown> | null),
      websiteConfig: toPublicWebsiteConfig(siteCfgRes.data as Record<string, unknown> | null),
    });
  } catch (err) {
    console.error(`[${requestId}] GET /api/portfolio error:`, err instanceof Error ? err.message : 'Unexpected error');
    return res.status(500).json({ configured: true, error: 'Failed to load portfolio from database.' });
  }
});
