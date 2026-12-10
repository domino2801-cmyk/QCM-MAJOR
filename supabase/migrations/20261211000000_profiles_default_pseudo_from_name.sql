-- Ensure every new QCM-MAJOR profile gets its pseudo from the registration name.
-- Explicit pseudo metadata remains supported for future compatibility.
CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.profiles (
    id, email, name, speciality, role, pseudo, concours
  )
  VALUES (
    NEW.id,
    NEW.email,
    NULLIF(NEW.raw_user_meta_data ->> 'name', ''),
    NULLIF(NEW.raw_user_meta_data ->> 'specialty', ''),
    'user',
    COALESCE(
      NULLIF(BTRIM(NEW.raw_user_meta_data ->> 'pseudo'), ''),
      NULLIF(BTRIM(NEW.raw_user_meta_data ->> 'name'), '')
    ),
    COALESCE(
      NULLIF(UPPER(TRIM(NEW.raw_user_meta_data ->> 'concours')), ''),
      'BM4'
    )
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$function$;

-- Backfill only when the name is not already assigned to another profile.
-- Colliding legacy names are deliberately preserved and not duplicated.
UPDATE public.profiles AS p
SET pseudo = BTRIM(p.name)
WHERE NULLIF(BTRIM(p.pseudo), '') IS NULL
  AND NULLIF(BTRIM(p.name), '') IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.profiles AS other
    WHERE other.id <> p.id
      AND (
        LOWER(BTRIM(COALESCE(other.pseudo, ''))) = LOWER(BTRIM(p.name))
        OR LOWER(BTRIM(COALESCE(other."Pseudo", ''))) = LOWER(BTRIM(p.name))
      )
  );
