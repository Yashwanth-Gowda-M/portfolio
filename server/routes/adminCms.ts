import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { config } from '../config.js';
import { getSupabaseAdmin } from '../supabase.js';
import { recordSecurityEvent, requireAdminAuth, sanitizeExternalUrl } from '../security.js';
import { validateUploadedImage } from '../imageValidation.js';

function inferProjectLinkKind(label: string, url: string, kind?: string): 'github' | 'website' | 'other' {
  if (kind === 'github' || kind === 'website' || kind === 'other') return kind;
  const combined = `${label} ${url}`.toLowerCase();
  if (combined.includes('github.com') || combined.includes('github')) return 'github';
  if (url.startsWith('http://') || url.startsWith('https://')) return 'website';
  return 'other';
}

export const adminCmsRouter = Router();
adminCmsRouter.use(requireAdminAuth);

// Load full CMS state (including unpublished drafts)
adminCmsRouter.get('/all', async (_req, res) => {
  try {
    const supabase = getSupabaseAdmin();
    const [
      profiles,
      summaries,
      experiences,
      responsibilities,
      expSkills,
      education,
      certs,
      skillCategories,
      skills,
      achievements,
      projects,
      projTech,
      projLinks,
      contactInfo,
      socialLinks,
      resumeConfigs,
      websiteConfigs,
      workProjects,
    ] = await Promise.all([
      supabase.from('personal_profiles').select('*').order('updated_at', { ascending: false }),
      supabase.from('professional_summaries').select('*').order('sort_order', { ascending: true }),
      supabase.from('work_experiences').select('*').order('sort_order', { ascending: true }).order('start_date', { ascending: false }),
      supabase.from('experience_responsibilities').select('*').order('sort_order', { ascending: true }),
      supabase.from('experience_skills').select('*').order('sort_order', { ascending: true }),
      supabase.from('education_records').select('*').order('sort_order', { ascending: true }),
      supabase.from('certifications').select('*').order('sort_order', { ascending: true }),
      supabase.from('skill_categories').select('*').order('sort_order', { ascending: true }),
      supabase.from('skills').select('*').order('sort_order', { ascending: true }),
      supabase.from('achievements').select('*').order('sort_order', { ascending: true }),
      supabase.from('projects').select('*').order('sort_order', { ascending: true }),
      supabase.from('project_technologies').select('*').order('sort_order', { ascending: true }),
      supabase.from('project_links').select('*').order('sort_order', { ascending: true }),
      supabase.from('contact_info').select('*').order('updated_at', { ascending: false }),
      supabase.from('social_links').select('*').order('sort_order', { ascending: true }),
      supabase.from('resume_configs').select('*').order('updated_at', { ascending: false }),
      supabase.from('website_configs').select('*').order('updated_at', { ascending: false }),
      supabase.from('work_experience_projects').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: false }),
    ]);

    res.json({
      profiles: profiles.data || [],
      summaries: summaries.data || [],
      experiences: (experiences.data || []).map((e) => ({
        ...e,
        responsibilities: (responsibilities.data || []).filter((r) => r.experience_id === e.id),
        skills: (expSkills.data || []).filter((s) => s.experience_id === e.id),
      })),
      education: education.data || [],
      certs: certs.data || [],
      skillCategories: (skillCategories.data || []).map((c) => ({
        ...c,
        skills: (skills.data || []).filter((s) => s.category_id === c.id),
      })),
      achievements: achievements.data || [],
      projects: (projects.data || []).map((p) => ({
        ...p,
        technologies: (projTech.data || []).filter((t) => t.project_id === p.id),
        links: (projLinks.data || []).filter((l) => l.project_id === p.id),
      })),
      contactInfo: contactInfo.data || [],
      socialLinks: socialLinks.data || [],
      resumeConfigs: resumeConfigs.data || [],
      websiteConfigs: websiteConfigs.data || [],
      workProjects: workProjects.error ? [] : workProjects.data || [],
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load CMS data' });
  }
});

// Profile + Summary upsert
const profileSchema = z.object({
  id: z.string().uuid().optional(),
  full_name: z.string().trim().min(1).max(120),
  headline: z.string().trim().min(1).max(160),
  location: z.string().trim().max(160).optional().default(''),
  projects_completed_count: z.coerce.number().int().min(0).max(9999),
  availability_status: z.string().trim().max(120).optional().default('Ready=True  OpenToWork=True'),
  is_published: z.boolean().optional().default(true),
  summary_text: z.string().trim().min(1).max(5000),
});

adminCmsRouter.post('/profile', async (req, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const d = parsed.data;
  const supabase = getSupabaseAdmin();

  let profileId = d.id;
  if (profileId) {
    const { error } = await supabase
      .from('personal_profiles')
      .update({
        full_name: d.full_name,
        headline: d.headline,
        location: d.location,
        projects_completed_count: d.projects_completed_count,
        availability_status: d.availability_status,
        is_published: d.is_published,
      })
      .eq('id', profileId);
    if (error) return res.status(500).json({ error: error.message });
  } else {
    const { data: existing } = await supabase.from('personal_profiles').select('id').limit(1).maybeSingle();
    if (existing) {
      profileId = existing.id;
      await supabase
        .from('personal_profiles')
        .update({
          full_name: d.full_name,
          headline: d.headline,
          location: d.location,
          projects_completed_count: d.projects_completed_count,
          availability_status: d.availability_status,
          is_published: d.is_published,
        })
        .eq('id', profileId);
    } else {
      const { data: created, error } = await supabase
        .from('personal_profiles')
        .insert({
          full_name: d.full_name,
          headline: d.headline,
          location: d.location,
          projects_completed_count: d.projects_completed_count,
          availability_status: d.availability_status,
          is_published: d.is_published,
        })
        .select('id')
        .single();
      if (error || !created) return res.status(500).json({ error: error?.message || 'Insert failed' });
      profileId = created.id;
    }
  }

  const { data: existingSum } = await supabase.from('professional_summaries').select('id').limit(1).maybeSingle();
  if (existingSum) {
    await supabase
      .from('professional_summaries')
      .update({ profile_id: profileId, summary_text: d.summary_text, is_published: d.is_published })
      .eq('id', existingSum.id);
  } else {
    await supabase.from('professional_summaries').insert({
      profile_id: profileId,
      summary_text: d.summary_text,
      is_published: d.is_published,
      sort_order: 0,
    });
  }

  res.json({ ok: true, profileId });
});

// Work Experience CRUD
const expSchema = z.object({
  id: z.string().uuid().optional(),
  company: z.string().trim().min(1).max(160),
  role: z.string().trim().min(1).max(160),
  start_date: z.string().trim().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM format'),
  end_date: z.string().trim().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM format').nullable().optional(),
  sort_order: z.coerce.number().int().optional().default(0),
  is_published: z.boolean().optional().default(true),
  responsibilities: z.array(z.string().trim().min(1)).default([]),
  skills: z.array(z.string().trim().min(1)).default([]),
});

adminCmsRouter.post('/experience', async (req, res) => {
  const parsed = expSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const d = parsed.data;
  const supabase = getSupabaseAdmin();

  let expId = d.id;
  if (expId) {
    const { error } = await supabase
      .from('work_experiences')
      .update({
        company: d.company,
        role: d.role,
        start_date: d.start_date,
        end_date: d.end_date || null,
        sort_order: d.sort_order,
        is_published: d.is_published,
      })
      .eq('id', expId);
    if (error) return res.status(500).json({ error: error.message });
    await supabase.from('experience_responsibilities').delete().eq('experience_id', expId);
    await supabase.from('experience_skills').delete().eq('experience_id', expId);
  } else {
    const { data: created, error } = await supabase
      .from('work_experiences')
      .insert({
        company: d.company,
        role: d.role,
        start_date: d.start_date,
        end_date: d.end_date || null,
        sort_order: d.sort_order,
        is_published: d.is_published,
      })
      .select('id')
      .single();
    if (error || !created) return res.status(500).json({ error: error?.message || 'Insert failed' });
    expId = created.id;
  }

  if (d.responsibilities.length > 0) {
    await supabase.from('experience_responsibilities').insert(
      d.responsibilities.map((text, idx) => ({
        experience_id: expId,
        description: text,
        sort_order: idx,
      }))
    );
  }

  if (d.skills.length > 0) {
    await supabase.from('experience_skills').insert(
      d.skills.map((skill, idx) => ({
        experience_id: expId,
        skill_name: skill,
        sort_order: idx,
      }))
    );
  }

  res.json({ ok: true, id: expId });
});

adminCmsRouter.delete('/experience/:id', async (req, res) => {
  const { error } = await getSupabaseAdmin().from('work_experiences').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// Work Experience Project Pods CRUD
const workProjectSchema = z.object({
  id: z.string().uuid().optional(),
  experience_id: z.string().uuid().nullable().optional().default(null),
  name: z.string().trim().min(1, 'Pod / project name is required').max(180),
  version: z.string().trim().max(120).optional().default(''),
  status: z.string().trim().min(1).max(40).optional().default('Running'),
  overview_items: z
    .array(
      z.object({
        group: z.string().trim().max(80).optional().default('Overview'),
        key: z.string().trim().min(1, 'Overview key is required').max(100),
        value: z.string().trim().min(1, 'Overview value is required').max(500),
      })
    )
    .max(60)
    .optional()
    .default([]),
  description_points: z.array(z.string().trim().min(1)).default([]),
  sort_order: z.coerce.number().int().optional().default(0),
  is_published: z.boolean().optional().default(true),
});

adminCmsRouter.post('/work-project', async (req, res) => {
  const parsed = workProjectSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const { id, ...fields } = parsed.data;
  const supabase = getSupabaseAdmin();
  const formatWpError = (msg: string) => {
    if (/overview_items/i.test(msg) && /does not exist|schema cache/i.test(msg)) {
      return 'Database column "overview_items" is missing on "work_experience_projects". Please run migration 009_work_exp_projects_overview.sql in Supabase.';
    }
    if (/work_experience_projects/i.test(msg) && /does not exist|schema cache/i.test(msg)) {
      return 'Database table "work_experience_projects" does not exist yet. Please run migration 008_work_experience_projects.sql in Supabase.';
    }
    return msg;
  };

  if (id) {
    const { error } = await supabase.from('work_experience_projects').update(fields).eq('id', id);
    if (error) return res.status(500).json({ error: formatWpError(error.message) });
    return res.json({ ok: true, id });
  }
  const { data, error } = await supabase.from('work_experience_projects').insert(fields).select('id').single();
  if (error) return res.status(500).json({ error: formatWpError(error.message) });
  res.json({ ok: true, id: data.id });
});

adminCmsRouter.delete('/work-project/:id', async (req, res) => {
  const { error } = await getSupabaseAdmin().from('work_experience_projects').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// Education CRUD
const eduSchema = z.object({
  id: z.string().uuid().optional(),
  level: z.string().trim().min(1).max(160),
  institute: z.string().trim().min(1).max(200),
  year_of_passing: z.string().trim().min(1).max(60),
  marks: z.string().trim().max(40).optional().default('-'),
  sort_order: z.coerce.number().int().optional().default(0),
  is_published: z.boolean().optional().default(true),
});

adminCmsRouter.post('/education', async (req, res) => {
  const parsed = eduSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const { id, ...fields } = parsed.data;
  const supabase = getSupabaseAdmin();
  if (id) {
    const { error } = await supabase.from('education_records').update(fields).eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, id });
  }
  const { data, error } = await supabase.from('education_records').insert(fields).select('id').single();
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, id: data.id });
});

adminCmsRouter.delete('/education/:id', async (req, res) => {
  const { error } = await getSupabaseAdmin().from('education_records').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// Certifications CRUD
const certSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(180),
  issuer: z.string().trim().min(1).max(160),
  valid_from: z.string().trim().regex(/^\d{4}(-\d{2})?$/, 'Use YYYY or YYYY-MM'),
  valid_to: z.string().trim().regex(/^\d{4}(-\d{2})?$/, 'Use YYYY or YYYY-MM').nullable().optional(),
  credential_url: z.string().trim().max(500).optional().default(''),
  sort_order: z.coerce.number().int().optional().default(0),
  is_published: z.boolean().optional().default(true),
});

adminCmsRouter.post('/certification', async (req, res) => {
  const parsed = certSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const { id, ...fields } = parsed.data;
  const payload = {
    ...fields,
    valid_to: fields.valid_to || null,
    credential_url: sanitizeExternalUrl(fields.credential_url),
  };
  const supabase = getSupabaseAdmin();
  if (id) {
    const { error } = await supabase.from('certifications').update(payload).eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, id });
  }
  const { data, error } = await supabase.from('certifications').insert(payload).select('id').single();
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, id: data.id });
});

adminCmsRouter.delete('/certification/:id', async (req, res) => {
  const { error } = await getSupabaseAdmin().from('certifications').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// Skill Categories & Skills CRUD
const skillCategorySchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120),
  icon_key: z.string().trim().max(40).optional().default('cloud'),
  sort_order: z.coerce.number().int().optional().default(0),
  is_published: z.boolean().optional().default(true),
  skills: z.array(z.string().trim().min(1)).default([]),
});

adminCmsRouter.post('/skill-category', async (req, res) => {
  const parsed = skillCategorySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const d = parsed.data;
  const supabase = getSupabaseAdmin();

  let catId = d.id;
  if (catId) {
    const { error } = await supabase
      .from('skill_categories')
      .update({ name: d.name, icon_key: d.icon_key, sort_order: d.sort_order, is_published: d.is_published })
      .eq('id', catId);
    if (error) return res.status(500).json({ error: error.message });
    await supabase.from('skills').delete().eq('category_id', catId);
  } else {
    const { data, error } = await supabase
      .from('skill_categories')
      .insert({ name: d.name, icon_key: d.icon_key, sort_order: d.sort_order, is_published: d.is_published })
      .select('id')
      .single();
    if (error || !data) return res.status(500).json({ error: error?.message || 'Insert failed' });
    catId = data.id;
  }

  if (d.skills.length > 0) {
    await supabase.from('skills').insert(
      d.skills.map((s, idx) => ({
        category_id: catId,
        name: s,
        sort_order: idx,
        is_published: d.is_published,
      }))
    );
  }

  res.json({ ok: true, id: catId });
});

adminCmsRouter.delete('/skill-category/:id', async (req, res) => {
  const { error } = await getSupabaseAdmin().from('skill_categories').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// Achievements CRUD
const achSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(200),
  completions: z.string().trim().min(1, 'Completions value is required').max(32).optional().default('1/1'),
  description: z.string().trim().min(1).max(2000),
  image_url: z.string().trim().max(500).optional().default(''),
  proof_url: z.string().trim().max(500).optional().default(''),
  sort_order: z.coerce.number().int().optional().default(0),
  is_published: z.boolean().optional().default(true),
});

adminCmsRouter.post('/achievement', async (req, res) => {
  const parsed = achSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const { id, ...fields } = parsed.data;
  const payload = {
    ...fields,
    image_url: sanitizeExternalUrl(fields.image_url),
    proof_url: sanitizeExternalUrl(fields.proof_url),
  };
  const supabase = getSupabaseAdmin();
  const formatAchError = (msg: string) =>
    /completions/i.test(msg) && /does not exist|schema cache/i.test(msg)
      ? 'Database table "achievements" is missing the "completions" column. Please run migration 007_achievements_completions.sql in Supabase.'
      : msg;

  if (id) {
    const { error } = await supabase.from('achievements').update(payload).eq('id', id);
    if (error) return res.status(500).json({ error: formatAchError(error.message) });
    return res.json({ ok: true, id });
  }
  const { data, error } = await supabase.from('achievements').insert(payload).select('id').single();
  if (error) return res.status(500).json({ error: formatAchError(error.message) });
  res.json({ ok: true, id: data.id });
});

adminCmsRouter.delete('/achievement/:id', async (req, res) => {
  const { error } = await getSupabaseAdmin().from('achievements').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// Projects CRUD (with technologies and links)
const projectSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(180),
  description: z.string().trim().min(1).max(3000),
  image_url: z.string().trim().max(500).optional().default(''),
  status_label: z.string().trim().max(40).optional().default('Running'),
  sort_order: z.coerce.number().int().optional().default(0),
  is_published: z.boolean().optional().default(true),
  technologies: z.array(z.string().trim().min(1)).default([]),
  links: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(80),
        url: z.string().trim().min(1).max(500),
        kind: z.enum(['github', 'website', 'other']).optional(),
      })
    )
    .default([]),
});

adminCmsRouter.post('/project', async (req, res) => {
  const parsed = projectSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const d = parsed.data;
  const supabase = getSupabaseAdmin();
  const safeImageUrl = sanitizeExternalUrl(d.image_url);

  let projectId = d.id;
  if (projectId) {
    const { error } = await supabase
      .from('projects')
      .update({
        title: d.title,
        description: d.description,
        image_url: safeImageUrl,
        status_label: d.status_label,
        sort_order: d.sort_order,
        is_published: d.is_published,
      })
      .eq('id', projectId);
    if (error) return res.status(500).json({ error: error.message });
    await supabase.from('project_technologies').delete().eq('project_id', projectId);
    await supabase.from('project_links').delete().eq('project_id', projectId);
  } else {
    const { data, error } = await supabase
      .from('projects')
      .insert({
        title: d.title,
        description: d.description,
        image_url: safeImageUrl,
        status_label: d.status_label,
        sort_order: d.sort_order,
        is_published: d.is_published,
      })
      .select('id')
      .single();
    if (error || !data) return res.status(500).json({ error: error?.message || 'Insert failed' });
    projectId = data.id;
  }

  if (d.technologies.length > 0) {
    await supabase.from('project_technologies').insert(
      d.technologies.map((name, idx) => ({
        project_id: projectId,
        name,
        sort_order: idx,
      }))
    );
  }

  const validLinks = d.links
    .map((l) => {
      const url = sanitizeExternalUrl(l.url);
      return {
        label: l.label,
        url,
        kind: inferProjectLinkKind(l.label, url, l.kind),
      };
    })
    .filter((l) => Boolean(l.url));
  if (validLinks.length > 0) {
    await supabase.from('project_links').insert(
      validLinks.map((l, idx) => ({
        project_id: projectId,
        label: l.label,
        url: l.url,
        kind: l.kind,
        sort_order: idx,
      }))
    );
  }

  res.json({ ok: true, id: projectId });
});

adminCmsRouter.delete('/project/:id', async (req, res) => {
  const { error } = await getSupabaseAdmin().from('projects').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// Contact & Social Links
const contactSchema = z.object({
  id: z.string().uuid().optional(),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().max(40).optional().default(''),
  location: z.string().trim().max(200).optional().default(''),
  whatsapp_url: z.string().trim().max(500).optional().default(''),
  instagram_url: z.string().trim().max(500).optional().default(''),
  is_published: z.boolean().optional().default(true),
});

adminCmsRouter.post('/contact', async (req, res) => {
  const parsed = contactSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const { id, ...fields } = parsed.data;
  const payload = {
    ...fields,
    whatsapp_url: sanitizeExternalUrl(fields.whatsapp_url),
    instagram_url: sanitizeExternalUrl(fields.instagram_url),
  };
  const supabase = getSupabaseAdmin();
  if (id) {
    const { error } = await supabase.from('contact_info').update(payload).eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, id });
  }
  const { data: existing } = await supabase.from('contact_info').select('id').limit(1).maybeSingle();
  if (existing) {
    const { error } = await supabase.from('contact_info').update(payload).eq('id', existing.id);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, id: existing.id });
  }
  const { data, error } = await supabase.from('contact_info').insert(payload).select('id').single();
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, id: data.id });
});

const socialSchema = z.object({
  id: z.string().uuid().optional(),
  platform: z.string().trim().min(1).max(60),
  label: z.string().trim().min(1).max(200),
  url: z.string().trim().min(1).max(500),
  sort_order: z.coerce.number().int().optional().default(0),
  is_published: z.boolean().optional().default(true),
});

adminCmsRouter.post('/social', async (req, res) => {
  const parsed = socialSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const { id, ...fields } = parsed.data;
  const safeUrl = sanitizeExternalUrl(fields.url);
  if (!safeUrl) return res.status(400).json({ error: 'Invalid URL scheme (must be http/https).' });
  const payload = { ...fields, url: safeUrl };
  const supabase = getSupabaseAdmin();
  if (id) {
    const { error } = await supabase.from('social_links').update(payload).eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, id });
  }
  const { data, error } = await supabase.from('social_links').insert(payload).select('id').single();
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, id: data.id });
});

adminCmsRouter.delete('/social/:id', async (req, res) => {
  const { error } = await getSupabaseAdmin().from('social_links').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// Reorder helper across supported CMS tables
const reorderSchema = z.object({
  table: z.enum([
    'work_experiences',
    'work_experience_projects',
    'education_records',
    'certifications',
    'skill_categories',
    'achievements',
    'projects',
    'social_links',
  ]),
  orderedIds: z.array(z.string().uuid()).min(1),
});

adminCmsRouter.post('/reorder', async (req, res) => {
  const parsed = reorderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid reorder payload.' });
  const supabase = getSupabaseAdmin();
  await Promise.all(
    parsed.data.orderedIds.map((id, idx) =>
      supabase.from(parsed.data.table).update({ sort_order: idx }).eq('id', id)
    )
  );
  res.json({ ok: true });
});

// Image upload to Supabase Storage
const uploadSchema = z.object({
  filename: z.string().trim().min(1).max(160),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  base64Data: z.string().min(10),
  folder: z.enum(['projects', 'achievements', 'general']).optional().default('general'),
});

adminCmsRouter.post('/upload-image', async (req, res) => {
  const parsed = uploadSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid image upload payload.' });

  const validation = validateUploadedImage(parsed.data.base64Data, parsed.data.mimeType);
  if (!validation.ok || !validation.buffer || !validation.mimeType || !validation.ext) {
    return res.status(400).json({ error: validation.error || 'Invalid image file.' });
  }

  const objectPath = `${parsed.data.folder}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${validation.ext}`;

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.storage
    .from(config.storageBucket)
    .upload(objectPath, validation.buffer, {
      contentType: validation.mimeType,
      upsert: false,
    });

  if (error) {
    console.error(`[${String(res.locals.requestId || 'unknown')}] Storage upload failed:`, error.message);
    return res.status(500).json({ error: 'Image upload failed. Please try again.' });
  }

  const { data: publicUrlData } = supabase.storage
    .from(config.storageBucket)
    .getPublicUrl(objectPath);

  res.json({ ok: true, url: publicUrlData.publicUrl, path: objectPath });
});

// Optional, Admin-Reviewed One-Time Legacy Snapshot Import
adminCmsRouter.get('/import-legacy/preview', async (_req, res) => {
  try {
    const raw = await fs.readFile(path.resolve(import.meta.dirname, '..', 'legacySnapshot.json'), 'utf-8');
    const snapshot = JSON.parse(raw);
    const supabase = getSupabaseAdmin();
    const [{ data: siteCfg }, { count: profileCount }] = await Promise.all([
      supabase.from('website_configs').select('legacy_import_completed').limit(1).maybeSingle(),
      supabase.from('personal_profiles').select('id', { count: 'exact', head: true }),
    ]);

    res.json({
      alreadyImported: Boolean(siteCfg?.legacy_import_completed),
      existingProfileCount: profileCount || 0,
      snapshot,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load legacy preview' });
  }
});

adminCmsRouter.post('/import-legacy/execute', async (req, res) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data: siteCfg } = await supabase
      .from('website_configs')
      .select('id, legacy_import_completed')
      .limit(1)
      .maybeSingle();

    if (siteCfg?.legacy_import_completed && !req.body?.force) {
      return res.status(409).json({
        error: 'One-time legacy import has already been completed.',
      });
    }

    const raw = await fs.readFile(path.resolve(import.meta.dirname, '..', 'legacySnapshot.json'), 'utf-8');
    const snap = JSON.parse(raw);

    // 1. Profile & Summary
    const { data: profile, error: profErr } = await supabase
      .from('personal_profiles')
      .insert({ ...snap.profile, is_published: true })
      .select('id')
      .single();
    if (profErr) throw new Error(profErr.message);

    await supabase.from('professional_summaries').insert({
      profile_id: profile.id,
      summary_text: snap.summary,
      sort_order: 0,
      is_published: true,
    });

    // 2. Experience + Responsibilities + Skills
    for (let i = 0; i < snap.experience.length; i++) {
      const exp = snap.experience[i];
      const { data: expRow, error: expErr } = await supabase
        .from('work_experiences')
        .insert({
          company: exp.company,
          role: exp.role,
          start_date: exp.start_date,
          end_date: exp.end_date,
          sort_order: i,
          is_published: true,
        })
        .select('id')
        .single();
      if (expErr) throw new Error(expErr.message);

      if (exp.roles?.length) {
        await supabase.from('experience_responsibilities').insert(
          exp.roles.map((r: string, idx: number) => ({
            experience_id: expRow.id,
            description: r,
            sort_order: idx,
          }))
        );
      }
      if (exp.skills?.length) {
        await supabase.from('experience_skills').insert(
          exp.skills.map((s: string, idx: number) => ({
            experience_id: expRow.id,
            skill_name: s,
            sort_order: idx,
          }))
        );
      }
    }

    // 3. Education
    if (snap.education?.length) {
      await supabase.from('education_records').insert(
        snap.education.map((ed: Record<string, unknown>, idx: number) => ({
          ...ed,
          sort_order: idx,
          is_published: true,
        }))
      );
    }

    // 4. Certifications
    if (snap.certs?.length) {
      await supabase.from('certifications').insert(
        snap.certs.map((c: Record<string, unknown>, idx: number) => ({
          ...c,
          sort_order: idx,
          is_published: true,
        }))
      );
    }

    // 5. Skill Categories & Skills
    const skillEntries = Object.entries(snap.skills || {}) as Array<[string, string[]]>;
    for (let i = 0; i < skillEntries.length; i++) {
      const [catName, items] = skillEntries[i];
      const { data: catRow, error: catErr } = await supabase
        .from('skill_categories')
        .insert({ name: catName, sort_order: i, is_published: true })
        .select('id')
        .single();
      if (catErr) throw new Error(catErr.message);

      if (items.length) {
        await supabase.from('skills').insert(
          items.map((sk, idx) => ({
            category_id: catRow.id,
            name: sk,
            sort_order: idx,
            is_published: true,
          }))
        );
      }
    }

    // 6. Achievements
    if (snap.achievements?.length) {
      await supabase.from('achievements').insert(
        snap.achievements.map((a: Record<string, unknown>, idx: number) => ({
          ...a,
          sort_order: idx,
          is_published: true,
        }))
      );
    }

    // 7. Projects + Technologies + Links
    for (let i = 0; i < (snap.projects || []).length; i++) {
      const p = snap.projects[i];
      const { data: pRow, error: pErr } = await supabase
        .from('projects')
        .insert({
          title: p.title,
          description: p.description,
          image_url: p.image_url || '',
          status_label: 'Running',
          sort_order: i,
          is_published: true,
        })
        .select('id')
        .single();
      if (pErr) throw new Error(pErr.message);

      if (p.tech?.length) {
        await supabase.from('project_technologies').insert(
          p.tech.map((t: string, idx: number) => ({
            project_id: pRow.id,
            name: t,
            sort_order: idx,
          }))
        );
      }
      if (p.links?.length) {
        await supabase.from('project_links').insert(
          p.links.map((l: { label: string; url: string; kind?: string }, idx: number) => ({
            project_id: pRow.id,
            label: l.label,
            url: l.url,
            kind: inferProjectLinkKind(l.label, l.url, l.kind),
            sort_order: idx,
          }))
        );
      }
    }

    // 8. Contact & Social Links
    await supabase.from('contact_info').insert({
      ...snap.contact,
      is_published: true,
    });

    if (snap.socialLinks?.length) {
      await supabase.from('social_links').insert(
        snap.socialLinks.map((s: Record<string, unknown>, idx: number) => ({
          ...s,
          sort_order: idx,
          is_published: true,
        }))
      );
    }

    // 9. Website & Resume Config
    if (siteCfg) {
      await supabase
        .from('website_configs')
        .update({ ...snap.websiteConfig, legacy_import_completed: true })
        .eq('id', siteCfg.id);
    } else {
      await supabase
        .from('website_configs')
        .insert({ ...snap.websiteConfig, legacy_import_completed: true });
    }

    const { data: existingResume } = await supabase.from('resume_configs').select('id').limit(1).maybeSingle();
    if (!existingResume) {
      await supabase.from('resume_configs').insert({
        filename_prefix: 'Yashwanth_Gowda_M_Resume',
        is_active: true,
      });
    }

    await recordSecurityEvent({
      eventType: 'LEGACY_PORTFOLIO_IMPORTED',
      severity: 'INFO',
      actorEmail: req.admin!.email,
      path: req.originalUrl,
    });

    res.json({ ok: true, message: 'Legacy portfolio data imported into Supabase successfully.' });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Import failed' });
  }
});
