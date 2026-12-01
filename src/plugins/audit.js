import { enableAuditing, setAuditDestination } from '@defra/cdp-auditing'

import { sharedLogDestination } from '#/plugins/logger-options.js'

/**
 * Sends audit events to CDP's audit stream with `@defra/cdp-auditing` (API,
 * section 9; BD6). With ECS logs, as in every CDP environment, audit events
 * share the application and request logs' destination
 * (`setAuditDestination`), so their JSON lines never interleave. Audit
 * events have their own `audit` level, so they're written whatever
 * `LOG_LEVEL` is, and even with `LOG_ENABLED` false (BD18). Only
 * `CDP_AUDIT_ENABLED=false` turns them off, which the start-up checks
 * refuse outside local development.
 *
 * The events themselves are built in
 * `src/common/helpers/logging/audit-events.js`.
 */
export const auditing = {
  plugin: {
    name: 'audit',
    register: (_server, { isEnabled }) => {
      if (sharedLogDestination) {
        setAuditDestination(sharedLogDestination)
      }
      enableAuditing(isEnabled)
    }
  }
}
