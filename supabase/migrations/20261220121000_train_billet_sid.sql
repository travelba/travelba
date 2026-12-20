-- SID approuvé du modèle train_billet. L’ancien SID refusé n’est pas repris.
insert into public.crm_whatsapp_content_sids (env_name, content_sid, friendly_name, updated_at)
values (
  'TWILIO_CONTENT_TRAIN_BILLET',
  'HX2d51dda7bff2a15f86787c1defbf59f0',
  'train_billet',
  now()
)
on conflict (env_name) do update
set
  content_sid = excluded.content_sid,
  friendly_name = excluded.friendly_name,
  updated_at = now()
where public.crm_whatsapp_content_sids.content_sid is distinct from excluded.content_sid;
