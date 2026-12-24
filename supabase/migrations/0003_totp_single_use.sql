-- Each two-step code works once: the time step of the last accepted code only moves forward.
alter table members add column totp_last_step bigint not null default 0;
