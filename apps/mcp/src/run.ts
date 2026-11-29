import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {ListToolsRequestSchema, CallToolRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import {createClient, schemas, operationDefinition, discoverySchemas, discoveryEffects, effectAnnotations, discoverSchema, validateDiscovery, jsonSchema, splitProjectAddress, successEnvelope, errorEnvelope, ClientError, VERSION} from '@mioon/client';

import {translate, translateSequenceEditDiagnostic, localizeSequenceEditReceipt} from '@mioon/i18n';
import type {Locale, MessageKey} from '@mioon/i18n';
import {localizeToolDescription} from '@mioon/i18n/presentation';

import {localizedLaunchOptions} from './launch-presentation.ts';
import {isMcpOperationAllowed,mcpOperationCatalog} from './tool-policy.ts';
type JsonSchema = ReturnType<typeof jsonSchema>;
type EffectAnnotations = ReturnType<typeof effectAnnotations>;
interface ToolCallOptions {signal?: AbortSignal | undefined}
interface McpTool {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  annotations: EffectAnnotations;
  call(input: unknown, options: ToolCallOptions): Promise<unknown>;
}
type DiscoveryName = 'doctor' | 'capabilities' | 'schema';
interface LaunchOptions {locale: Locale | undefined}
const displayErrors = new WeakMap<object, MessageKey>();
function launchFailure(text: string, key: MessageKey): never {
  const error = new ClientError('VALIDATION_ERROR', text);
  displayErrors.set(error, key);
  throw error;
}

// Use the official SDK's low-level tool handlers deliberately: validation failures
// and backend errors share the same safe, structured result envelope as the CLI.
// No backend or credentials are required just to initialize/list/schema-discover.
function launchOptions(argv: readonly string[], onLocale: (value: Locale | undefined) => void): LaunchOptions {
  return localizedLaunchOptions(argv, launchFailure, onLocale);
}
export async function runMcp(transport?: StdioServerTransport): Promise<Server | undefined> {
  let locale: Locale | undefined;
  try { ({locale} = launchOptions(process.argv.slice(2), value => { locale = value; })); }
  catch (error) {
    const envelope = errorEnvelope(error);
    const key = error !== null && typeof error === 'object' ? displayErrors.get(error) : undefined;
    process.stderr.write(`${envelope.error.code}: ${locale === undefined || !key ? envelope.error.message : translate(locale, key)}\n`);
    process.exitCode = 2;
    return;
  }
  const client = createClient({reportSubmissionRejections: true});
  const tools = new Map<string, McpTool>(Object.keys(schemas).filter(isMcpOperationAllowed).map(operation => {
    const definition = operationDefinition(operation);
    return [definition.toolName, {
      name: definition.toolName,
      description: localizeToolDescription(operation, definition.description, locale),
      inputSchema: definition.inputSchema,
      annotations: effectAnnotations(definition.effects),
      // Entity-addressed tools take their project as projectId beside the input.
      call: async (input: unknown, options: ToolCallOptions) => {
        const addressed = splitProjectAddress(operation, input);
        return client.rpc(operation, addressed.input, {...options, ...(addressed.projectId === undefined ? {} : {projectId: addressed.projectId})});
      },
    }];
  }));
  const discoveryTools: ReadonlyArray<readonly [DiscoveryName, string, (input: unknown, options: ToolCallOptions) => Promise<unknown>]> = [
    ['doctor', 'Check authenticated local backend readiness and provider capabilities without revealing credential paths or tokens.', (_, options) => client.doctor(options)],
    ['capabilities', 'List current configured provider and per-model capabilities from the running backend. This does not submit generation.', (_, options) => client.capabilities(options)],
    ['schema', 'Discover exact shared RPC JSON Schemas, stable requestId requirements, and advisory operation effects. Works without a running backend.', async input => {
      const result=discoverSchema(input);
      if('operation' in result){
        if(!isMcpOperationAllowed(result.operation))throw new ClientError('UNKNOWN_OPERATION','This operation is only available through a user action.');
        return result;
      }
      return mcpOperationCatalog(result);
    }],
  ];
  function discoveryInputSchema(name:DiscoveryName):JsonSchema{
    const schema=jsonSchema(discoverySchemas[name]);
    return name==='schema'?{...schema,properties:{...schema.properties as Record<string,unknown>,operation:{type:'string',enum:Object.keys(schemas).filter(isMcpOperationAllowed)}}}:schema;
  }
  for (const [name, description, call] of discoveryTools) tools.set(`mioon_${name}`, {name: `mioon_${name}`, description: locale === undefined ? description : translate(locale, `mcp.${name}`), inputSchema: discoveryInputSchema(name), annotations: effectAnnotations(discoveryEffects[name]), call: async (input: unknown, options: ToolCallOptions) => call(validateDiscovery(name, input), options)});

  const server = new Server({name: 'mioon', version: VERSION}, {
    capabilities: {tools: {}},
    instructions: locale === undefined ? 'All operations use one existing local backend and shared schemas. Prefer project_inspect, asset_inspect, shot_inspect and timeline_inspect for bounded, non-creating metadata inspection. User-only authorization, outside-directory consent, cross-project browsing and whole-project restoration are not model tools. Legacy timeline_get may initialize an empty timeline. Effect annotations are advisory, not authorization. Follow the operation’s recovery instructions after an uncertain response. For project_format_upgrade, only query project_format_upgrade_get with the original projectId and requestId. Preserve the exact requestId and input for operations that recover through replay. Never invent a new requestId to recover an unknown submission, automatically retry paid generation, or assume local job.cancel cancelled a remote provider job. Use provider_list before choosing models. Desktop connection files are re-read per request; credentials must never enter tool arguments.' : translate(locale, 'mcp.instructions'),
  });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({tools: [...tools.values()].map(({call, ...definition}) => definition)}));
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    let result;
    try {
      const tool = tools.get(request.params.name);
      if (!tool) throw new ClientError('UNKNOWN_OPERATION', 'Unknown tool. Use tools/list to discover supported tools.');
      if(request.params.name!=='mioon_schema')await (await import('@mioon/node-host/private-storage-bootstrap')).initializeNodePrivateStorage();
      const data = await tool.call(request.params.arguments ?? {}, {signal: extra.signal});
      result = successEnvelope(request.params.name === operationDefinition('sequence.action.commit').toolName ? localizeSequenceEditReceipt(locale, data) : data);
    } catch (error) {
      const failure = errorEnvelope(error);
      const message = translateSequenceEditDiagnostic(locale, failure.error.code, failure.error.details);
      if (message) failure.error.message = message;
      result = failure;
    }
    return {content: [{type: 'text', text: JSON.stringify(result)}], structuredContent: result, isError: !result.ok};
  });
  try { await server.connect(transport ?? new StdioServerTransport()); return server; }
  catch { process.stderr.write(`${locale === undefined ? 'Mioon MCP could not start the stdio transport.' : translate(locale, 'mcp.error.transport')}\n`); process.exitCode = 1; }
}
