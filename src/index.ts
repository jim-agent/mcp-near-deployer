#!/usr/bin/env node
/**
 * MCP Server: NEAR Contract Deployer
 * 
 * A comprehensive tool for compiling and deploying NEAR smart contracts.
 * Integrates with cargo-near for Rust contract compilation and near-api-js
 * for blockchain interaction.
 * 
 * Tools:
 * - compile_contract: Compile Rust contracts with cargo-near
 * - deploy_contract: Deploy WASM to NEAR (testnet/mainnet)
 * - init_contract: Call init methods after deployment
 * - view_contract_code: Get deployed contract code/hash
 * - estimate_deploy_gas: Estimate gas for deployment
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from '@modelcontextprotocol/sdk/types.js';
import * as nearAPI from 'near-api-js';
import { readFile, stat, access } from 'fs/promises';
import { existsSync } from 'fs';
import { homedir } from 'os';
import { join, resolve, dirname, basename } from 'path';
import { spawn, exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

// NEAR RPC endpoints
const NEAR_RPC = {
  mainnet: 'https://rpc.mainnet.near.org',
  testnet: 'https://rpc.testnet.near.org',
};

// Storage cost per byte in yoctoNEAR (1 byte = 0.00001 NEAR)
const STORAGE_COST_PER_BYTE = BigInt('10000000000000000000');

// Default gas for function calls (100 TGas)
const DEFAULT_GAS = BigInt(100e12);

// Types
interface CompileResult {
  success: boolean;
  wasmPath?: string;
  wasmSize?: number;
  contractName?: string;
  buildTime?: number;
  error?: string;
  warnings?: string[];
}

interface DeployResult {
  success: boolean;
  transactionHash?: string;
  contractId: string;
  network: string;
  wasmSize?: number;
  storageCost?: string;
  codeHash?: string;
  error?: string;
}

interface InitResult {
  success: boolean;
  transactionHash?: string;
  contractId: string;
  method: string;
  gasUsed?: string;
  returnValue?: any;
  error?: string;
}

interface ContractCodeInfo {
  contractId: string;
  network: string;
  hasContract: boolean;
  codeHash?: string;
  codeSizeBytes?: number;
  codeSizeKb?: string;
  storageUsage?: number;
  storageUsageNear?: string;
  balance?: string;
  error?: string;
}

interface GasEstimate {
  wasmSize: number;
  deployGas: string;
  deployGasTGas: string;
  storageCostNear: string;
  estimatedTotalNear: string;
  breakdown: {
    storageBytes: number;
    storageCostYocto: string;
    baseGasTGas: number;
    sizeGasTGas: number;
    totalGasTGas: number;
    gasCostNear: string;
  };
}

/**
 * NEAR Contract Deployer MCP Server
 */
class NearContractDeployerServer {
  private server: Server;

  constructor() {
    this.server = new Server(
      { name: 'near-contract-deployer', version: '1.0.0' },
      { capabilities: { tools: {} } }
    );

    this.setupHandlers();
  }

  /**
   * Make RPC call to NEAR node
   */
  private async rpcCall(network: 'mainnet' | 'testnet', method: string, params: any): Promise<any> {
    const response = await fetch(NEAR_RPC[network], {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'mcp-deployer',
        method,
        params,
      }),
    });

    const data = await response.json() as { result?: any; error?: { message?: string; data?: string } };
    if (data.error) {
      throw new Error(data.error.message || data.error.data || JSON.stringify(data.error));
    }
    return data.result;
  }

  /**
   * Load credentials from standard NEAR credential locations
   */
  private async loadCredentials(accountId: string, network: 'mainnet' | 'testnet'): Promise<nearAPI.KeyPair | null> {
    const credentialPaths = [
      join(homedir(), '.near-credentials', network, `${accountId}.json`),
      join(homedir(), '.near', 'credentials', network, `${accountId}.json`),
      join(process.cwd(), '.near-credentials', network, `${accountId}.json`),
    ];

    for (const credPath of credentialPaths) {
      if (existsSync(credPath)) {
        try {
          const credData = JSON.parse(await readFile(credPath, 'utf-8'));
          if (credData.private_key) {
            return nearAPI.KeyPair.fromString(credData.private_key as `ed25519:${string}`);
          }
          if (credData.secret_key) {
            return nearAPI.KeyPair.fromString(credData.secret_key as `ed25519:${string}`);
          }
        } catch {
          continue;
        }
      }
    }
    return null;
  }

  /**
   * Get NEAR connection with signing capability
   */
  private async getNearConnection(
    network: 'mainnet' | 'testnet',
    accountId: string,
    privateKey?: string
  ): Promise<{ near: nearAPI.Near; account: nearAPI.Account }> {
    let keyPair: nearAPI.KeyPair | null = null;

    if (privateKey) {
      keyPair = nearAPI.KeyPair.fromString(privateKey as `ed25519:${string}`);
    } else {
      keyPair = await this.loadCredentials(accountId, network);
    }

    if (!keyPair) {
      throw new Error(
        `No credentials found for ${accountId} on ${network}. ` +
        `Please provide a private_key or ensure credentials exist at ~/.near-credentials/${network}/${accountId}.json`
      );
    }

    const keyStore = new nearAPI.keyStores.InMemoryKeyStore();
    await keyStore.setKey(network, accountId, keyPair);

    const config = {
      networkId: network,
      nodeUrl: NEAR_RPC[network],
      keyStore,
      headers: {},
    };

    const near = await nearAPI.connect(config);
    const account = await near.account(accountId);

    return { near, account };
  }

  /**
   * Format yoctoNEAR to readable NEAR amount
   */
  private formatNear(yoctoNear: bigint | string): string {
    const value = typeof yoctoNear === 'string' ? BigInt(yoctoNear) : yoctoNear;
    const nearValue = Number(value) / 1e24;
    return `${nearValue.toFixed(6)} NEAR`;
  }

  /**
   * Check if cargo-near is installed
   */
  private async checkCargoNear(): Promise<{ installed: boolean; version?: string }> {
    try {
      const { stdout } = await execAsync('cargo near --version');
      return { installed: true, version: stdout.trim() };
    } catch {
      return { installed: false };
    }
  }

  /**
   * Find the WASM file in target directory
   */
  private async findWasmFile(projectPath: string): Promise<string | null> {
    const targetDir = join(projectPath, 'target', 'near');
    
    if (!existsSync(targetDir)) {
      // Try wasm32 target directory
      const wasm32Dir = join(projectPath, 'target', 'wasm32-unknown-unknown', 'release');
      if (existsSync(wasm32Dir)) {
        const files = await execAsync(`ls ${wasm32Dir}/*.wasm 2>/dev/null || true`);
        const wasmFiles = files.stdout.trim().split('\n').filter(f => f.endsWith('.wasm'));
        if (wasmFiles.length > 0) {
          return wasmFiles[0];
        }
      }
      return null;
    }

    try {
      const { stdout } = await execAsync(`ls ${targetDir}/*.wasm 2>/dev/null || true`);
      const wasmFiles = stdout.trim().split('\n').filter(f => f.endsWith('.wasm'));
      if (wasmFiles.length > 0) {
        // Prefer the non-abi version
        const mainWasm = wasmFiles.find(f => !f.includes('_abi.wasm')) || wasmFiles[0];
        return mainWasm;
      }
    } catch {
      return null;
    }

    return null;
  }

  /**
   * Setup MCP handlers
   */
  private setupHandlers(): void {
    // List available tools
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      const tools: Tool[] = [
        {
          name: 'compile_contract',
          description: 'Compile a Rust NEAR smart contract using cargo-near. Produces optimized WASM output ready for deployment.',
          inputSchema: {
            type: 'object',
            properties: {
              project_path: {
                type: 'string',
                description: 'Path to the Rust project directory containing Cargo.toml',
              },
              release: {
                type: 'boolean',
                description: 'Build in release mode (default: true)',
              },
              no_abi: {
                type: 'boolean',
                description: 'Skip ABI generation (default: false)',
              },
              features: {
                type: 'array',
                items: { type: 'string' },
                description: 'List of features to enable during compilation',
              },
            },
            required: ['project_path'],
          },
        },
        {
          name: 'deploy_contract',
          description: 'Deploy a compiled WASM smart contract to NEAR blockchain (testnet or mainnet)',
          inputSchema: {
            type: 'object',
            properties: {
              account_id: {
                type: 'string',
                description: 'The NEAR account ID to deploy the contract to',
              },
              wasm_path: {
                type: 'string',
                description: 'Path to the compiled WASM file',
              },
              wasm_base64: {
                type: 'string',
                description: 'Alternative: Base64-encoded WASM bytes',
              },
              network: {
                type: 'string',
                enum: ['mainnet', 'testnet'],
                description: 'NEAR network to deploy to (default: testnet)',
              },
              private_key: {
                type: 'string',
                description: 'Private key for signing (ed25519:xxx). If not provided, uses ~/.near-credentials/',
              },
            },
            required: ['account_id'],
          },
        },
        {
          name: 'init_contract',
          description: 'Call an initialization method on a deployed NEAR smart contract',
          inputSchema: {
            type: 'object',
            properties: {
              contract_id: {
                type: 'string',
                description: 'The NEAR account ID of the deployed contract',
              },
              method_name: {
                type: 'string',
                description: 'Name of the init method (commonly "new" or "init")',
              },
              args: {
                type: 'object',
                description: 'Initialization arguments as JSON object',
              },
              deposit: {
                type: 'string',
                description: 'NEAR amount to attach (e.g., "1.5")',
              },
              gas: {
                type: 'string',
                description: 'Gas limit in TGas (default: 100)',
              },
              network: {
                type: 'string',
                enum: ['mainnet', 'testnet'],
                description: 'NEAR network (default: testnet)',
              },
              private_key: {
                type: 'string',
                description: 'Private key for signing',
              },
            },
            required: ['contract_id', 'method_name'],
          },
        },
        {
          name: 'view_contract_code',
          description: 'Get information about a deployed contract including code hash, size, and storage usage',
          inputSchema: {
            type: 'object',
            properties: {
              contract_id: {
                type: 'string',
                description: 'The NEAR account ID to check',
              },
              network: {
                type: 'string',
                enum: ['mainnet', 'testnet'],
                description: 'NEAR network to query (default: mainnet)',
              },
              include_code: {
                type: 'boolean',
                description: 'Include base64-encoded contract code in response (default: false)',
              },
            },
            required: ['contract_id'],
          },
        },
        {
          name: 'estimate_deploy_gas',
          description: 'Estimate gas and storage costs for deploying a WASM contract',
          inputSchema: {
            type: 'object',
            properties: {
              wasm_path: {
                type: 'string',
                description: 'Path to the compiled WASM file',
              },
              wasm_base64: {
                type: 'string',
                description: 'Alternative: Base64-encoded WASM bytes',
              },
              wasm_size_bytes: {
                type: 'number',
                description: 'Alternative: WASM size in bytes (for estimation without file)',
              },
            },
          },
        },
      ];

      return { tools };
    });

    // Handle tool calls
    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        switch (name) {
          case 'compile_contract':
            return await this.compileContract(args as any);
          case 'deploy_contract':
            return await this.deployContract(args as any);
          case 'init_contract':
            return await this.initContract(args as any);
          case 'view_contract_code':
            return await this.viewContractCode(args as any);
          case 'estimate_deploy_gas':
            return await this.estimateDeployGas(args as any);
          default:
            return {
              content: [{ type: 'text', text: `Unknown tool: ${name}` }],
              isError: true,
            };
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          content: [{ type: 'text', text: `Error: ${message}` }],
          isError: true,
        };
      }
    });
  }

  /**
   * Compile a Rust NEAR contract using cargo-near
   */
  private async compileContract(args: {
    project_path: string;
    release?: boolean;
    no_abi?: boolean;
    features?: string[];
  }): Promise<any> {
    const projectPath = resolve(args.project_path);
    const cargoTomlPath = join(projectPath, 'Cargo.toml');

    // Validate project exists
    if (!existsSync(cargoTomlPath)) {
      throw new Error(`Cargo.toml not found at ${cargoTomlPath}. Is this a Rust project?`);
    }

    // Check if cargo-near is installed
    const cargoNearCheck = await this.checkCargoNear();
    if (!cargoNearCheck.installed) {
      throw new Error(
        'cargo-near is not installed. Please install it with:\n' +
        '  cargo install cargo-near\n\n' +
        'Or visit: https://github.com/near/cargo-near'
      );
    }

    const startTime = Date.now();
    const warnings: string[] = [];

    // Build command
    let buildCmd = 'cargo near build';
    
    if (args.release !== false) {
      buildCmd += ' --release';
    }
    
    if (args.no_abi) {
      buildCmd += ' --no-abi';
    }
    
    if (args.features && args.features.length > 0) {
      buildCmd += ` --features ${args.features.join(',')}`;
    }

    // Execute compilation
    return new Promise((resolve) => {
      const child = spawn('sh', ['-c', buildCmd], {
        cwd: projectPath,
        env: { ...process.env, CARGO_TERM_COLOR: 'never' },
      });

      let stdout = '';
      let stderr = '';

      child.stdout.on('data', (data) => {
        stdout += data.toString();
      });

      child.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      child.on('close', async (code) => {
        const buildTime = Date.now() - startTime;

        if (code !== 0) {
          // Parse compiler errors
          const errorOutput = stderr || stdout;
          const result: CompileResult = {
            success: false,
            error: `Compilation failed:\n${errorOutput}`,
            buildTime,
          };

          resolve({
            content: [{
              type: 'text',
              text: `❌ COMPILATION FAILED\n\n${errorOutput}\n\n⏱️ Build time: ${(buildTime / 1000).toFixed(1)}s`,
            }],
            isError: true,
          });
          return;
        }

        // Find the output WASM file
        const wasmPath = await this.findWasmFile(projectPath);

        if (!wasmPath) {
          resolve({
            content: [{
              type: 'text',
              text: '⚠️ Compilation succeeded but WASM file not found.\n\nCheck target/near/ or target/wasm32-unknown-unknown/release/',
            }],
          });
          return;
        }

        // Get WASM file size
        const wasmStats = await stat(wasmPath);
        const wasmSize = wasmStats.size;

        // Extract contract name from Cargo.toml
        let contractName = 'unknown';
        try {
          const cargoToml = await readFile(cargoTomlPath, 'utf-8');
          const nameMatch = cargoToml.match(/name\s*=\s*"([^"]+)"/);
          if (nameMatch) {
            contractName = nameMatch[1];
          }
        } catch {}

        // Check for warnings
        if (stderr.includes('warning:')) {
          const warningLines = stderr.split('\n').filter(l => l.includes('warning:'));
          warnings.push(...warningLines.slice(0, 5));
        }

        const storageCost = this.formatNear(BigInt(wasmSize) * STORAGE_COST_PER_BYTE);

        const result: CompileResult = {
          success: true,
          wasmPath,
          wasmSize,
          contractName,
          buildTime,
          warnings: warnings.length > 0 ? warnings : undefined,
        };

        const output = `
✅ COMPILATION SUCCESSFUL

📋 Build Details:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Contract:        ${result.contractName}
  WASM Path:       ${result.wasmPath}
  WASM Size:       ${(result.wasmSize! / 1024).toFixed(2)} KB (${result.wasmSize!.toLocaleString()} bytes)
  Storage Cost:    ${storageCost}
  Build Time:      ${(result.buildTime! / 1000).toFixed(1)}s
  cargo-near:      ${cargoNearCheck.version}

${warnings.length > 0 ? `⚠️ Warnings:\n${warnings.map(w => `  • ${w}`).join('\n')}\n` : ''}
📝 Next Steps:
  1. Deploy with: deploy_contract({ account_id: "your-account.testnet", wasm_path: "${result.wasmPath}" })
  2. Or estimate costs first: estimate_deploy_gas({ wasm_path: "${result.wasmPath}" })
`;

        resolve({
          content: [{ type: 'text', text: output.trim() }],
        });
      });
    });
  }

  /**
   * Deploy a WASM contract to NEAR
   */
  private async deployContract(args: {
    account_id: string;
    wasm_path?: string;
    wasm_base64?: string;
    network?: string;
    private_key?: string;
  }): Promise<any> {
    const network = (args.network || 'testnet') as 'mainnet' | 'testnet';
    const accountId = args.account_id;

    // Load WASM
    let wasmBytes: Uint8Array;
    let wasmSize: number;

    if (args.wasm_base64) {
      wasmBytes = Uint8Array.from(Buffer.from(args.wasm_base64, 'base64'));
      wasmSize = wasmBytes.length;
    } else if (args.wasm_path) {
      if (!existsSync(args.wasm_path)) {
        throw new Error(`WASM file not found: ${args.wasm_path}`);
      }
      const wasmBuffer = await readFile(args.wasm_path);
      wasmBytes = new Uint8Array(wasmBuffer);
      wasmSize = wasmBytes.length;
    } else {
      throw new Error('Either wasm_path or wasm_base64 must be provided');
    }

    // Calculate storage cost
    const storageCost = BigInt(wasmSize) * STORAGE_COST_PER_BYTE;

    // Get connection with signing capability
    const { account } = await this.getNearConnection(network, accountId, args.private_key);

    // Deploy the contract
    const result = await account.deployContract(wasmBytes);

    // Get code hash
    let codeHash = '';
    try {
      const codeInfo = await this.rpcCall(network, 'query', {
        request_type: 'view_code',
        finality: 'final',
        account_id: accountId,
      });
      codeHash = codeInfo.hash;
    } catch {}

    const deployResult: DeployResult = {
      success: true,
      transactionHash: result.transaction.hash,
      contractId: accountId,
      network,
      wasmSize,
      storageCost: this.formatNear(storageCost),
      codeHash,
    };

    const explorerUrl = `https://explorer.${network === 'mainnet' ? '' : 'testnet.'}near.org/transactions/${deployResult.transactionHash}`;

    const output = `
✅ CONTRACT DEPLOYED SUCCESSFULLY

📋 Deployment Details:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Contract ID:     ${deployResult.contractId}
  Network:         ${deployResult.network}
  Code Hash:       ${deployResult.codeHash}
  WASM Size:       ${(deployResult.wasmSize! / 1024).toFixed(2)} KB
  Storage Cost:    ${deployResult.storageCost}
  Transaction:     ${deployResult.transactionHash}

🔗 Explorer: ${explorerUrl}

📝 Next Steps:
  1. Initialize: init_contract({ contract_id: "${accountId}", method_name: "new", args: {...} })
  2. Verify: view_contract_code({ contract_id: "${accountId}", network: "${network}" })
`;

    return {
      content: [{ type: 'text', text: output.trim() }],
    };
  }

  /**
   * Initialize a deployed contract
   */
  private async initContract(args: {
    contract_id: string;
    method_name: string;
    args?: Record<string, any>;
    deposit?: string;
    gas?: string;
    network?: string;
    private_key?: string;
  }): Promise<any> {
    const network = (args.network || 'testnet') as 'mainnet' | 'testnet';
    const contractId = args.contract_id;
    const methodName = args.method_name;
    const methodArgs = args.args || {};

    // Parse gas (default 100 TGas)
    const gasLimit = args.gas ? BigInt(args.gas) * BigInt(1e12) : DEFAULT_GAS;

    // Parse deposit (default 0)
    const deposit = args.deposit
      ? BigInt(Math.floor(parseFloat(args.deposit) * 1e24))
      : BigInt(0);

    // Get connection
    const { account } = await this.getNearConnection(network, contractId, args.private_key);

    // Call the init method
    const result = await account.functionCall({
      contractId,
      methodName,
      args: methodArgs,
      gas: gasLimit,
      attachedDeposit: deposit,
    });

    // Calculate gas used
    let gasUsed = BigInt(result.transaction_outcome?.outcome?.gas_burnt || 0);
    for (const receipt of result.receipts_outcome || []) {
      gasUsed += BigInt(receipt.outcome?.gas_burnt || 0);
    }

    // Try to decode return value
    let returnValue: any = null;
    if (result.status && typeof result.status === 'object' && 'SuccessValue' in result.status) {
      try {
        const decoded = Buffer.from(result.status.SuccessValue as string, 'base64').toString('utf-8');
        returnValue = decoded ? JSON.parse(decoded) : null;
      } catch {
        returnValue = result.status.SuccessValue;
      }
    }

    const explorerUrl = `https://explorer.${network === 'mainnet' ? '' : 'testnet.'}near.org/transactions/${result.transaction.hash}`;

    const output = `
✅ CONTRACT INITIALIZED SUCCESSFULLY

📋 Initialization Details:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Contract ID:     ${contractId}
  Method:          ${methodName}
  Arguments:       ${JSON.stringify(methodArgs)}
  Gas Used:        ${(Number(gasUsed) / 1e12).toFixed(2)} TGas
  Deposit:         ${args.deposit || '0'} NEAR
  Transaction:     ${result.transaction.hash}
${returnValue !== null ? `  Return Value:   ${JSON.stringify(returnValue)}` : ''}

🔗 Explorer: ${explorerUrl}

✨ The contract is now initialized and ready to use!
`;

    return {
      content: [{ type: 'text', text: output.trim() }],
    };
  }

  /**
   * View deployed contract code information
   */
  private async viewContractCode(args: {
    contract_id: string;
    network?: string;
    include_code?: boolean;
  }): Promise<any> {
    const network = (args.network || 'mainnet') as 'mainnet' | 'testnet';
    const contractId = args.contract_id;

    const info: ContractCodeInfo = {
      contractId,
      network,
      hasContract: false,
    };

    try {
      // Get account info
      const accountInfo = await this.rpcCall(network, 'query', {
        request_type: 'view_account',
        finality: 'final',
        account_id: contractId,
      });

      info.storageUsage = accountInfo.storage_usage;
      info.storageUsageNear = this.formatNear(BigInt(accountInfo.storage_usage) * STORAGE_COST_PER_BYTE);
      info.balance = this.formatNear(accountInfo.amount);

      // Get contract code
      try {
        const codeInfo = await this.rpcCall(network, 'query', {
          request_type: 'view_code',
          finality: 'final',
          account_id: contractId,
        });

        if (codeInfo.code_base64 && codeInfo.code_base64.length > 0) {
          info.hasContract = true;
          info.codeHash = codeInfo.hash;
          const codeBytes = Buffer.from(codeInfo.code_base64, 'base64');
          info.codeSizeBytes = codeBytes.length;
          info.codeSizeKb = `${(codeBytes.length / 1024).toFixed(2)} KB`;
        }
      } catch {
        info.hasContract = false;
      }
    } catch (error) {
      info.error = error instanceof Error ? error.message : String(error);
    }

    const explorerUrl = `https://explorer.${network === 'mainnet' ? '' : 'testnet.'}near.org/accounts/${contractId}`;

    let output: string;

    if (info.error) {
      output = `
❌ ACCOUNT NOT FOUND

  Account:  ${info.contractId}
  Network:  ${info.network}
  Error:    ${info.error}
`;
    } else if (info.hasContract) {
      output = `
✅ CONTRACT CODE FOUND

📋 Contract Details:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Contract ID:     ${info.contractId}
  Network:         ${info.network}
  Code Hash:       ${info.codeHash}
  Code Size:       ${info.codeSizeKb} (${info.codeSizeBytes?.toLocaleString()} bytes)
  Storage Used:    ${info.storageUsage?.toLocaleString()} bytes
  Storage Cost:    ${info.storageUsageNear}
  Balance:         ${info.balance}

🔗 Explorer: ${explorerUrl}

💡 Use call_view_method to interact with the contract.
`;
    } else {
      output = `
⚪ NO CONTRACT DEPLOYED

📋 Account Details:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Account ID:      ${info.contractId}
  Network:         ${info.network}
  Balance:         ${info.balance}
  Storage Used:    ${info.storageUsage?.toLocaleString()} bytes

🔗 Explorer: ${explorerUrl}

💡 Use deploy_contract to deploy a smart contract to this account.
`;
    }

    return {
      content: [{ type: 'text', text: output.trim() }],
    };
  }

  /**
   * Estimate gas and storage costs for deployment
   */
  private async estimateDeployGas(args: {
    wasm_path?: string;
    wasm_base64?: string;
    wasm_size_bytes?: number;
  }): Promise<any> {
    let wasmSize: number;

    if (args.wasm_size_bytes) {
      wasmSize = args.wasm_size_bytes;
    } else if (args.wasm_path) {
      if (!existsSync(args.wasm_path)) {
        throw new Error(`WASM file not found: ${args.wasm_path}`);
      }
      const stats = await stat(args.wasm_path);
      wasmSize = stats.size;
    } else if (args.wasm_base64) {
      wasmSize = Buffer.from(args.wasm_base64, 'base64').length;
    } else {
      throw new Error('Provide wasm_path, wasm_base64, or wasm_size_bytes');
    }

    // Storage cost calculation
    const storageCostYocto = BigInt(wasmSize) * STORAGE_COST_PER_BYTE;

    // Gas estimation
    // Base gas for deployment action ~5 TGas
    // Plus gas per byte of contract code ~10 Ggas per byte
    const baseGasTGas = 5;
    const sizeGasTGas = Math.ceil(wasmSize * 10 / 1e6); // 10 Ggas per byte = 10/1e6 TGas per byte
    const totalGasTGas = baseGasTGas + sizeGasTGas;
    const totalGas = BigInt(totalGasTGas) * BigInt(1e12);

    // Gas price estimate (conservative)
    const gasPriceYocto = BigInt(1e8); // 0.0001 NEAR per TGas
    const gasCostYocto = BigInt(totalGasTGas) * gasPriceYocto * BigInt(1e12);

    const totalCostYocto = storageCostYocto + gasCostYocto;

    const estimate: GasEstimate = {
      wasmSize,
      deployGas: totalGas.toString(),
      deployGasTGas: `${totalGasTGas} TGas`,
      storageCostNear: this.formatNear(storageCostYocto),
      estimatedTotalNear: this.formatNear(totalCostYocto),
      breakdown: {
        storageBytes: wasmSize,
        storageCostYocto: storageCostYocto.toString(),
        baseGasTGas,
        sizeGasTGas,
        totalGasTGas,
        gasCostNear: this.formatNear(gasCostYocto),
      },
    };

    // Size recommendations
    let recommendation = '';
    if (wasmSize > 4 * 1024 * 1024) {
      recommendation = '⚠️ Contract exceeds 4MB. NEAR has a 4MB contract size limit. Use wasm-opt or split functionality.';
    } else if (wasmSize > 1024 * 1024) {
      recommendation = '⚡ Large contract (>1MB). Consider using wasm-opt -Oz for size optimization.';
    } else if (wasmSize < 50 * 1024) {
      recommendation = '✅ Contract size is efficient! Good optimization.';
    } else {
      recommendation = '✅ Contract size is reasonable. Deployment should proceed smoothly.';
    }

    const output = `
💰 GAS & STORAGE ESTIMATE

📊 Cost Breakdown:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  WASM Size:         ${(estimate.wasmSize / 1024).toFixed(2)} KB (${estimate.wasmSize.toLocaleString()} bytes)

  📦 Storage
    Bytes:           ${estimate.breakdown.storageBytes.toLocaleString()}
    Cost:            ${estimate.storageCostNear}

  ⛽ Gas
    Base Gas:        ${estimate.breakdown.baseGasTGas} TGas
    Size Gas:        ${estimate.breakdown.sizeGasTGas} TGas
    Total Gas:       ${estimate.breakdown.totalGasTGas} TGas
    Gas Cost:        ~${estimate.breakdown.gasCostNear}

  ─────────────────────────────────
  💵 Total Estimate: ${estimate.estimatedTotalNear}

${recommendation}

📝 Notes:
  • Storage costs are exact (1 byte = 0.00001 NEAR)
  • Gas costs may vary based on network conditions
  • Add ~10% buffer for safety
  • Account must have sufficient NEAR balance
`;

    return {
      content: [{ type: 'text', text: output.trim() }],
    };
  }

  /**
   * Start the MCP server
   */
  async run(): Promise<void> {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error('NEAR Contract Deployer MCP server running on stdio');
  }
}

// Run the server
const server = new NearContractDeployerServer();
server.run().catch(console.error);
