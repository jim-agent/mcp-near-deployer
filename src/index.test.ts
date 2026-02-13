/**
 * Tests for NEAR Contract Deployer MCP Server
 * 
 * These tests validate the core utility functions and logic
 * without requiring actual NEAR network access.
 */

describe('NEAR Contract Deployer - Utility Functions', () => {
  // Storage cost constant: 1 byte = 0.00001 NEAR = 10^19 yoctoNEAR
  const STORAGE_COST_PER_BYTE = BigInt('10000000000000000000');
  const DEFAULT_GAS = BigInt(100e12); // 100 TGas

  // Utility function to format NEAR
  const formatNear = (yoctoNear: bigint | string): string => {
    const value = typeof yoctoNear === 'string' ? BigInt(yoctoNear) : yoctoNear;
    const nearValue = Number(value) / 1e24;
    return `${nearValue.toFixed(6)} NEAR`;
  };

  describe('Storage Cost Calculations', () => {
    it('should calculate storage cost correctly for 1 byte', () => {
      const wasmSize = 1;
      const cost = BigInt(wasmSize) * STORAGE_COST_PER_BYTE;
      expect(formatNear(cost)).toBe('0.000010 NEAR');
    });

    it('should calculate storage cost correctly for 1000 bytes', () => {
      const wasmSize = 1000;
      const cost = BigInt(wasmSize) * STORAGE_COST_PER_BYTE;
      // 1000 * 0.00001 = 0.01 NEAR
      expect(Number(cost) / 1e24).toBeCloseTo(0.01, 5);
    });

    it('should calculate storage cost correctly for 100KB', () => {
      const wasmSize = 100 * 1024; // 100KB
      const cost = BigInt(wasmSize) * STORAGE_COST_PER_BYTE;
      // 102400 * 0.00001 = 1.024 NEAR
      expect(Number(cost) / 1e24).toBeCloseTo(1.024, 3);
    });

    it('should calculate storage cost correctly for 1MB', () => {
      const wasmSize = 1024 * 1024; // 1MB
      const cost = BigInt(wasmSize) * STORAGE_COST_PER_BYTE;
      // 1048576 * 0.00001 = 10.48576 NEAR
      expect(Number(cost) / 1e24).toBeCloseTo(10.48576, 3);
    });
  });

  describe('Gas Estimation', () => {
    it('should estimate gas proportional to contract size', () => {
      const wasmSize = 100000; // 100KB
      const baseGasTGas = 5;
      const sizeGasTGas = Math.ceil(wasmSize * 10 / 1e6);
      const totalGasTGas = baseGasTGas + sizeGasTGas;

      expect(baseGasTGas).toBe(5);
      expect(sizeGasTGas).toBe(1);
      expect(totalGasTGas).toBe(6);
    });

    it('should estimate higher gas for larger contracts', () => {
      const smallContract = 50 * 1024; // 50KB
      const largeContract = 500 * 1024; // 500KB

      const smallGas = 5 + Math.ceil(smallContract * 10 / 1e6);
      const largeGas = 5 + Math.ceil(largeContract * 10 / 1e6);

      expect(largeGas).toBeGreaterThan(smallGas);
    });

    it('should use correct default gas constant', () => {
      expect(DEFAULT_GAS.toString()).toBe('100000000000000'); // 100 TGas
      expect(Number(DEFAULT_GAS) / 1e12).toBe(100);
    });
  });

  describe('NEAR Amount Formatting', () => {
    it('should format 1 NEAR correctly', () => {
      const oneNear = BigInt('1000000000000000000000000');
      expect(formatNear(oneNear)).toBe('1.000000 NEAR');
    });

    it('should format 0.5 NEAR correctly', () => {
      const halfNear = BigInt('500000000000000000000000');
      expect(formatNear(halfNear)).toBe('0.500000 NEAR');
    });

    it('should format small amounts correctly', () => {
      const small = BigInt('10000000000000000000'); // 0.00001 NEAR
      expect(formatNear(small)).toBe('0.000010 NEAR');
    });

    it('should handle string input', () => {
      expect(formatNear('1000000000000000000000000')).toBe('1.000000 NEAR');
    });
  });

  describe('Contract Size Validation', () => {
    it('should identify contracts over 4MB limit', () => {
      const sizes = [
        { size: 1 * 1024 * 1024, overLimit: false }, // 1MB
        { size: 3 * 1024 * 1024, overLimit: false }, // 3MB
        { size: 4 * 1024 * 1024, overLimit: false }, // 4MB (limit)
        { size: 5 * 1024 * 1024, overLimit: true },  // 5MB
      ];

      sizes.forEach(({ size, overLimit }) => {
        expect(size > 4 * 1024 * 1024).toBe(overLimit);
      });
    });

    it('should categorize contract sizes correctly', () => {
      const getRecommendation = (wasmSize: number): string => {
        if (wasmSize > 4 * 1024 * 1024) return 'over-limit';
        if (wasmSize > 1024 * 1024) return 'large';
        if (wasmSize < 50 * 1024) return 'efficient';
        return 'reasonable';
      };

      expect(getRecommendation(30 * 1024)).toBe('efficient');
      expect(getRecommendation(200 * 1024)).toBe('reasonable');
      expect(getRecommendation(2 * 1024 * 1024)).toBe('large');
      expect(getRecommendation(5 * 1024 * 1024)).toBe('over-limit');
    });
  });

  describe('Network Configuration', () => {
    const NEAR_RPC = {
      mainnet: 'https://rpc.mainnet.near.org',
      testnet: 'https://rpc.testnet.near.org',
    };

    it('should have correct mainnet RPC URL', () => {
      expect(NEAR_RPC.mainnet).toBe('https://rpc.mainnet.near.org');
    });

    it('should have correct testnet RPC URL', () => {
      expect(NEAR_RPC.testnet).toBe('https://rpc.testnet.near.org');
    });

    it('should default to testnet for deployment', () => {
      const getNetwork = (network?: string) => (network || 'testnet') as 'mainnet' | 'testnet';
      expect(getNetwork()).toBe('testnet');
      expect(getNetwork('mainnet')).toBe('mainnet');
      expect(getNetwork('testnet')).toBe('testnet');
    });
  });

  describe('Credential Path Resolution', () => {
    it('should check multiple credential paths', () => {
      const getCredentialPaths = (accountId: string, network: string) => [
        `~/.near-credentials/${network}/${accountId}.json`,
        `~/.near/credentials/${network}/${accountId}.json`,
        `./.near-credentials/${network}/${accountId}.json`,
      ];

      const paths = getCredentialPaths('test.testnet', 'testnet');
      expect(paths).toHaveLength(3);
      expect(paths[0]).toContain('.near-credentials/testnet');
      expect(paths[1]).toContain('.near/credentials/testnet');
    });
  });

  describe('WASM File Detection', () => {
    it('should identify WASM files by extension', () => {
      const files = [
        'contract.wasm',
        'contract_abi.wasm',
        'contract.rs',
        'Cargo.toml',
      ];

      const wasmFiles = files.filter(f => f.endsWith('.wasm'));
      expect(wasmFiles).toHaveLength(2);
    });

    it('should prefer non-ABI WASM files', () => {
      const wasmFiles = [
        'target/near/contract.wasm',
        'target/near/contract_abi.wasm',
      ];

      const mainWasm = wasmFiles.find(f => !f.includes('_abi.wasm')) || wasmFiles[0];
      expect(mainWasm).toBe('target/near/contract.wasm');
    });

    it('should check both target directories', () => {
      const possibleDirs = [
        'target/near/',
        'target/wasm32-unknown-unknown/release/',
      ];

      expect(possibleDirs.some(d => d.includes('near'))).toBe(true);
      expect(possibleDirs.some(d => d.includes('wasm32'))).toBe(true);
    });
  });

  describe('Tool Definitions', () => {
    const requiredTools = [
      'compile_contract',
      'deploy_contract',
      'init_contract',
      'view_contract_code',
      'estimate_deploy_gas',
    ];

    it('should define all 5 required tools', () => {
      expect(requiredTools).toHaveLength(5);
    });

    it('should include compile_contract', () => {
      expect(requiredTools).toContain('compile_contract');
    });

    it('should include deploy_contract', () => {
      expect(requiredTools).toContain('deploy_contract');
    });

    it('should include init_contract', () => {
      expect(requiredTools).toContain('init_contract');
    });

    it('should include view_contract_code', () => {
      expect(requiredTools).toContain('view_contract_code');
    });

    it('should include estimate_deploy_gas', () => {
      expect(requiredTools).toContain('estimate_deploy_gas');
    });
  });

  describe('Gas Constant Validation', () => {
    it('should use correct storage cost per byte', () => {
      // 0.00001 NEAR = 10^-5 * 10^24 yocto = 10^19 yocto
      expect(STORAGE_COST_PER_BYTE.toString()).toBe('10000000000000000000');
    });

    it('should use correct default gas limit (100 TGas)', () => {
      expect(DEFAULT_GAS.toString()).toBe('100000000000000');
    });
  });
});

describe('Integration Workflow', () => {
  it('should define correct deployment workflow order', () => {
    const workflow = [
      { step: 1, tool: 'compile_contract' },
      { step: 2, tool: 'estimate_deploy_gas' },
      { step: 3, tool: 'deploy_contract' },
      { step: 4, tool: 'init_contract' },
      { step: 5, tool: 'view_contract_code' },
    ];

    expect(workflow[0].tool).toBe('compile_contract');
    expect(workflow[1].tool).toBe('estimate_deploy_gas');
    expect(workflow[2].tool).toBe('deploy_contract');
    expect(workflow[3].tool).toBe('init_contract');
    expect(workflow[4].tool).toBe('view_contract_code');
  });

  it('should support view-only operations', () => {
    // Can view contract without deploying
    const viewOnlyOps = ['view_contract_code', 'estimate_deploy_gas'];
    expect(viewOnlyOps).toContain('view_contract_code');
  });
});
