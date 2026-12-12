-- Storage buckets, Realtime and reference data.

-- Private buckets. There are deliberately no policies on storage.objects:
-- browsers never touch Storage with their own credentials. The server hands out
-- short-lived signed URLs (upload and download) after checking the user.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'originals', 'originals', false, 52428800,
    array['application/pdf', 'image/jpeg', 'image/png', 'image/tiff', 'image/heic', 'image/heif']
  ),
  ('pages', 'pages', false, 20971520, array['image/png', 'image/jpeg', 'image/webp']),
  ('exports', 'exports', false, 104857600, null)
on conflict (id) do nothing;

-- Live status updates in the UI. Realtime applies the SELECT policies above.
alter publication supabase_realtime add table public.documents;

-- Acme's own CIF. It must never be extracted as the supplier of a document.
-- More group companies can be added in Ajustes.
insert into public.company_entities (name, nif)
values ('Acme', 'A11111119')
on conflict (nif) do nothing;
