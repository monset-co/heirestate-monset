-- The website's enquiry form asks who referred them, or which agent they'd like (src/sections/Enquiry.jsx).
-- on_website: whether an account is offered there by name; the site owner's own account isn't.
alter table admin_users add column on_website boolean not null default true;
update admin_users set on_website = false where lower(email) like 'ryardjunior07@%';

-- what they wrote, as they wrote it: an agent's name (then the lead is that agent's) or whoever sent them
alter table leads add column referred_by text check (length(referred_by) <= 100);
