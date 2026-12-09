import { createAppAuth } from '@octokit/auth-app'

import { removeNil } from '../remove-nil.js'
import { createOctokitCdpAuthStrategy } from '../github/octokit-cdp-auth-strategy.js'
import { fetchGitHubToken } from '../github/github-token.js'
import { createLogger } from '../logging/logger.js'

/**
 * @typedef {object} GitHubConfig
 * @property {string|null} baseUrl
 * @property {string} authStrategy:
 * @property {object} app
 * @property {string} app.id
 * @property {string} app.privateKey
 * @property {string} app.installationId
 * @property {string} monoLambda.githubTokenUrl
 */

/**
 * @typedef {import('@octokit/core').Octokit} Octokit
 * @typedef {import('@octokit/core').Constructor} Constructor
 * @typedef {import('@octokit/graphql').graphql} graphql
 */

const logger = createLogger()

/**
 * Builds the Octokit and graphql instances to be used across the app
 * @param {Octokit & Constructor} OctokitExtra
 * @param {GitHubConfig} gitHubConfig
 * @returns {{octokit: Octokit, graphql: graphql}}
 */
function octokitFactory(OctokitExtra, gitHubConfig) {
  const baseUrl = gitHubConfig.baseUrl

  let authConfig = {}
  if (gitHubConfig.authStrategy === 'monolambda') {
    const monoLambdaUrl = gitHubConfig.monoLambda.githubTokenUrl
    logger.info(
      `Setting up octokit using mono-lambda token broker: ${monoLambdaUrl}`
    )
    authConfig = {
      authStrategy: () =>
        createOctokitCdpAuthStrategy({
          fetchToken: fetchGitHubToken,
          monoLambdaUrl,
          logger
        })
    }
  } else {
    logger.info('Setting up ocotkit using GitHub app auth')
    authConfig = {
      auth: {
        appId: gitHubConfig.app.id,
        privateKey: Buffer.from(gitHubConfig.app.privateKey, 'base64').toString(
          'utf8'
        ),
        installationId: gitHubConfig.app.installationId
      },
      authStrategy: createAppAuth
    }
  }

  const octokit = new OctokitExtra(
    removeNil({
      ...authConfig,
      request: { baseUrl },
      baseUrl
    })
  )

  const graphql = octokit.graphql.defaults(
    removeNil({
      request: {
        hook: octokit.auth.hook
      },
      baseUrl
    })
  )

  return { octokit, graphql }
}

export { octokitFactory }
