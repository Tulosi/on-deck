-- The functions read and write the key tables as service_role; new tables here get no grants by default.
grant all on app_secrets, app_service_status to service_role;
