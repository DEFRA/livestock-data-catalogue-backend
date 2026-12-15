import { enableAuditing, setAuditDestination } from '@defra/cdp-auditing'

import { sharedLogDestination } from '#/plugins/logger-options.js'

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
