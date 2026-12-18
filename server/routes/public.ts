import { Router } from 'express';
import { config, getIntegrationStatus, validateRequiredEnv } from '../config.js';
import { getPublicSupabaseConfig, getSupabaseAdmin, isSupabaseConfigured } from '../supabase.js';

export const publicRouter = Router();

publicRouter.get('/health', (_req, res) => {
  const envValidation = validateRequiredEnv();
  res.json({
    ok: true,
    integrations: getIntegrationStatus(),
    envValidation,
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
      // Non-fatal; public portfolio loader handles DB readiness reporting
    }
  }

  res.json({
    supabase: supabasePublic,
    siteName,
    otpResendCooldownSeconds: config.otpResendCooldownSeconds,
    integrations: getIntegrationStatus(),
  });
});

publicRouter.get('/portfolio', async (_req, res) => {
  if (!isSupabaseConfigured()) {
    return res.status(503).json({
      configured: false,
      error: 'Supabase is not configured. Please provide NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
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
      supabase.from('personal_profiles').select('*').eq('is_published', true).order('updated_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('professional_summaries').select('*').eq('is_published', true).order('sort_order', { ascending: true }).limit(1).maybeSingle(),
      supabase.from('work_experiences').select('*').eq('is_published', true).order('sort_order', { ascending: true }).order('start_date', { ascending: false }),
      supabase.from('experience_responsibilities').select('*').order('sort_order', { ascending: true }),
      supabase.from('experience_skills').select('*').order('sort_order', { ascending: true }),
      supabase.from('education_records').select('*').eq('is_published', true).order('sort_order', { ascending: true }),
      supabase.from('certifications').select('*').eq('is_published', true).order('sort_order', { ascending: true }),
      supabase.from('skill_categories').select('*').eq('is_published', true).order('sort_order', { ascending: true }),
      supabase.from('skills').select('*').eq('is_published', true).order('sort_order', { ascending: true }),
      supabase.from('achievements').select('*').eq('is_published', true).order('sort_order', { ascending: true }),
      supabase.from('projects').select('*').eq('is_published', true).order('sort_order', { ascending: true }),
      supabase.from('project_technologies').select('*').order('sort_order', { ascending: true }),
      supabase.from('project_links').select('*').order('sort_order', { ascending: true }),
      supabase.from('contact_info').select('*').eq('is_published', true).order('updated_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('social_links').select('*').eq('is_published', true).order('sort_order', { ascending: true }),
      supabase.from('resume_configs').select('*').eq('is_active', true).order('updated_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('website_configs').select('*').order('updated_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('work_experience_projects').select('*').eq('is_published', true).order('sort_order', { ascending: true }).order('created_at', { ascending: false }),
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
      return res.status(500).json({
        configured: true,
        error: `Database query error: ${errors[0]!.message}. Have you executed the Supabase SQL migrations?`,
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
      resumeConfig: resumeCfgRes.data || null,
      websiteConfig: siteCfgRes.data || null,
    });
  } catch (err) {
    console.error('GET /api/portfolio error:', err);
    return res.status(500).json({ configured: true, error: 'Failed to load portfolio from database.' });
  }
});
