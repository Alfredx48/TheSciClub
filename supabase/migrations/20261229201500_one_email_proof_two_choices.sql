-- The link and short code share the locked proof row, send limits and attempt
-- budget. The link stays usable for an hour, the code for ten minutes.
alter table private.email_proofs add column short_code_hash text;

create function public.start_paired_email_proof(p_account uuid, p_link_hash text, p_short_hash text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  address text;
begin
  address := public.start_email_proof(p_account, p_link_hash, true);
  if address is not null then
    update private.email_proofs set short_code_hash = p_short_hash where account = p_account;
  end if;
  return address;
end;
$$;

-- A legacy send must also retire any previous short code.
create function private.clear_paired_email_code()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.short_code_hash := null;
  return new;
end;
$$;
create trigger clear_paired_email_code before update of code_hash on private.email_proofs
for each row execute function private.clear_paired_email_code();

create function public.finish_paired_email_proof(p_account uuid, p_short_hash text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  proof private.email_proofs%rowtype;
begin
  if not private.hold_unproven(p_account) then return false; end if;
  select * into proof from private.email_proofs where account = p_account for update;
  if not found then return false; end if;
  if proof.by_link then
    if proof.sent_at <= now() - interval '10 minutes' or proof.short_code_hash is null then
      return false;
    end if;
    if proof.short_code_hash = p_short_hash then
      return public.finish_email_proof(p_account, proof.code_hash);
    end if;
    -- The original verifier counts a wrong guess under the same lock.
    return public.finish_email_proof(p_account, '');
  end if;
  return public.finish_email_proof(p_account, p_short_hash);
end;
$$;

revoke all on function public.start_paired_email_proof(uuid,text,text),
  public.finish_paired_email_proof(uuid,text) from public, anon, authenticated;
grant execute on function public.start_paired_email_proof(uuid,text,text),
  public.finish_paired_email_proof(uuid,text) to service_role;
