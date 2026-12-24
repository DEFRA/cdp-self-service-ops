import { config } from '#config/config.js'

import { createLogger } from '../../../helpers/logging/logger.js'
import { fetcher } from '../../../helpers/fetcher.js'
import Joi from 'joi'
import {
  environmentValidation,
  userWithIdValidation,
  migrationIdValidation,
  repositoryNameValidation
} from '@defra/cdp-validation-kit'

const recordImportValidation = Joi.object({
  cdpImportId: migrationIdValidation,
  service: repositoryNameValidation,
  path: Joi.string().required(),
  environment: environmentValidation,
  importTarget: Joi.string().valid('postgres', 'mongo').required(),
  user: userWithIdValidation
})

/**
 * Record database migration in portal-backend so we can join it up with events.
 * @param {Options} options
 * @returns {Promise<{Response}|Response>}
 */
export async function recordDataImport({
  cdpImportId,
  service,
  environment,
  path,
  target,
  user
}) {
  const logger = createLogger()

  const url = `${config.get('portalBackendUrl')}/imports/runs`

  logger.info(
    `Recording db ${target} import ${service}:${path} in ${environment} run ${cdpImportId} by ${user.displayName}`
  )

  const body = {
    cdpImportId,
    service,
    path,
    environment,
    importTarget: target,
    user
  }

  Joi.assert(body, recordImportValidation)

  return fetcher(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  })
}
