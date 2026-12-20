import { getTerrainHeight, getBaseTerrainHeight, getRiverCenter } from './terrain';
import { globalTerrainConfig } from './terrainConfig';
import { PlacedBlock, DraggableLog } from '../store';
import { getUpdateFlag, hasAnyOffsets, getOffsetXY } from './terrainOffsets';
import { shouldUpdate as shouldUpdateMud, updateMudSaturation } from './mudEngine';

import { getSimConfig } from './qualityTier';

export const WATER_SIZE = getSimConfig().waterSize;
export const WATER_HALF = WATER_SIZE / 2;
export const SEA_LEVEL = -15;

const _velScratch = { x: 0, z: 0 };

export class WaterEngine {
  size = WATER_SIZE;
  W = new Float32Array(this.size * this.size);
  T = new Float32Array(this.size * this.size);
  T_base = new Float32Array(this.size * this.size);
  T_terrain = new Float32Array(this.size * this.size);
  VX = new Float32Array(this.size * this.size);
  VZ = new Float32Array(this.size * this.size);
  
  // Pre-allocated swap buffers for shift() so moving 1m allocates 0 bytes on the heap
  private _swapW = new Float32Array(this.size * this.size);
  private _swapT = new Float32Array(this.size * this.size);
  private _swapT_base = new Float32Array(this.size * this.size);
  private _swapT_terrain = new Float32Array(this.size * this.size);
  private _swapVX = new Float32Array(this.size * this.size);
  private _swapVZ = new Float32Array(this.size * this.size);

  // Pre-allocated arrays for the simulation loop to prevent GC OOM crashes natively
  outFlow = new Float32Array(this.size * this.size * 4);
  newT = new Float32Array(this.size * this.size);
  RenderY = new Float32Array(this.size * this.size);
  renderStamp = 0;
  
  originX = 0;
  originZ = 0;
  initialized = false;
  
  lastOffsetsStamp = 0;
  lastBlocksCount = 0;
  lastLogsCount = 0;
  lastOriginX: number | null = null;
  lastOriginZ: number | null = null;

  update(px: number, pz: number, blocks: PlacedBlock[], draggableLogs: DraggableLog[], dt: number, rainIntensity: number = 0) {
    const newOx = Math.floor(px);
    const newOz = Math.floor(pz);

    if (!this.initialized) {
      this.originX = newOx;
      this.originZ = newOz;
      this.initBase();
      this.initialized = true;
    } else if (newOx !== this.originX || newOz !== this.originZ) {
      this.shift(newOx, newOz);
    }

    this.updateTerrain(blocks, draggableLogs);
    
    // Apply rain
    if (rainIntensity > 0) {
      const rainAmount = rainIntensity * dt * 0.5; // Adjust rain volume here
      for (let i = 0; i < this.size * this.size; i++) {
        this.W[i] += rainAmount;
      }
    }
    
    // Run simulation steps (fixed time step for stability)
    const fixedDt = 1.0 / 60.0;
    // Cap substeps aggressively at 2 to prevent CPU death-spiral on slow VMs
    const steps = Math.min(Math.max(1, Math.ceil(dt / fixedDt)), 2);
    for (let i = 0; i < steps; i++) {
      this.simulate();
    }
    
    // Update mud saturation at 1Hz — piggybacked on WaterEngine tick
    // Uses our pre-computed W[] and T_base[] arrays (zero additional terrain lookups)
    if (shouldUpdateMud(Date.now())) {
      updateMudSaturation(this.W, this.T_base, this.size, this.originX, this.originZ, WATER_HALF);
    }

    // Evaluate the final target rendering heights off the render thread
    this.updateRenderY();
  }

  /**
   * Compute natural baseline water depth for a newly exposed cell:
   * - Inside the river channel: fills from both banks' mean height (with a minimum natural channel depth
   *   when terrain is unmodified, while respecting player dams/mounds via `hFull`).
   * - In the estuary / ocean (`hFull < SEA_LEVEL`): immediately fills up to `SEA_LEVEL = -15`.
   */
  private seedCellWater(wx: number, wz: number, hBase: number, hFull: number): number {
    let w = 0;
    const rw = globalTerrainConfig.riverWidth;
    const riverX = getRiverCenter(wz);
    const dist = Math.abs(wx - riverX);
    if (dist < rw) {
      const leftBank = getBaseTerrainHeight(riverX - rw, wz);
      const rightBank = getBaseTerrainHeight(riverX + rw, wz);
      const meanBank = (leftBank + rightBank) * 0.5;
      const bankDepth = Math.max(0, meanBank - 0.5 - hFull);
      // Guarantee continuous natural channel depth when bank noise dips locally, while respecting dams (hFull > hBase)
      const channelProfile = (1 - dist / rw) * Math.max(1.2, globalTerrainConfig.riverDepth * 0.45);
      const modRaise = Math.max(0, hFull - hBase);
      const minNatural = Math.max(0, channelProfile - modRaise);
      w = Math.max(bankDepth, minNatural);
    }
    if (hFull < SEA_LEVEL) {
      w = Math.max(w, SEA_LEVEL - hFull);
    }
    return w;
  }

  initBase() {
    for (let x = 0; x < this.size; x++) {
      for (let z = 0; z < this.size; z++) {
        const wx = this.originX - WATER_HALF + x;
        const wz = this.originZ - WATER_HALF + z;
        const hBase = getBaseTerrainHeight(wx, wz);
        const hFull = getTerrainHeight(wx, wz); // Keep getTerrainHeight for W/T initially
        const idx = x + z * this.size;
        this.T_base[idx] = hBase;
        this.T[idx] = hFull;
        this.T_terrain[idx] = hFull;
        this.VX[idx] = 0;
        this.VZ[idx] = 0;
        this.W[idx] = this.seedCellWater(wx, wz, hBase, hFull);
      }
    }
  }

  shift(newOx: number, newOz: number) {
    const dx = newOx - this.originX;
    const dz = newOz - this.originZ;
    
    const newW = this._swapW;
    const newT_base = this._swapT_base;
    const newT_terrain = this._swapT_terrain;
    const newT = this._swapT;
    const newVX = this._swapVX;
    const newVZ = this._swapVZ;
    
    for (let x = 0; x < this.size; x++) {
      for (let z = 0; z < this.size; z++) {
        const oldX = x + dx;
        const oldZ = z + dz;
        const idx = x + z * this.size;
        
        if (oldX >= 0 && oldX < this.size && oldZ >= 0 && oldZ < this.size) {
          const oldIdx = oldX + oldZ * this.size;
          newT_base[idx] = this.T_base[oldIdx];
          newT_terrain[idx] = this.T_terrain[oldIdx];
          newT[idx] = this.T[oldIdx];
          newVX[idx] = this.VX[oldIdx];
          newVZ[idx] = this.VZ[oldIdx];

          // When shifting in any direction, restore baseline river/ocean depth on newly entered boundary
          // rows/cols so fast camera pans (e.g. Osprey Cam) never pull a dry vacuum into the grid,
          // while keeping all interior simulated cells (and any impounded dams) 100% untouched.
          const isBoundaryRefill =
            (dz > 0 && oldZ >= this.size - 2) ||
            (dz < 0 && oldZ <= 1) ||
            (dx > 0 && oldX >= this.size - 1) ||
            (dx < 0 && oldX <= 0);
          if (isBoundaryRefill) {
            const wx = newOx - WATER_HALF + x;
            const wz = newOz - WATER_HALF + z;
            const seeded = this.seedCellWater(wx, wz, newT_base[idx], newT[idx]);
            newW[idx] = Math.max(this.W[oldIdx], seeded);
          } else {
            newW[idx] = this.W[oldIdx];
          }
        } else {
          const wx = newOx - WATER_HALF + x;
          const wz = newOz - WATER_HALF + z;
          const hBase = getBaseTerrainHeight(wx, wz);
          const hFull = getTerrainHeight(wx, wz);
          newT_base[idx] = hBase;
          newT_terrain[idx] = hFull;
          newT[idx] = hFull;
          newVX[idx] = 0;
          newVZ[idx] = 0;
          newW[idx] = this.seedCellWater(wx, wz, hBase, hFull);
        }
      }
    }
    
    // Ping-pong buffer references (0 heap allocations)
    this._swapW = this.W;               this.W = newW;
    this._swapT_base = this.T_base;     this.T_base = newT_base;
    this._swapT_terrain = this.T_terrain; this.T_terrain = newT_terrain;
    this._swapT = this.T;               this.T = newT;
    this._swapVX = this.VX;             this.VX = newVX;
    this._swapVZ = this.VZ;             this.VZ = newVZ;
    this.originX = newOx;
    this.originZ = newOz;
  }

  updateTerrain(blocks: PlacedBlock[], draggableLogs: DraggableLog[] = []) {
    // Read the stamp from the module-scope terrain offsets engine
    const stamp = getUpdateFlag();
    
    // Performance Optimization: Skip 25k loop overhead if nothing practically changed
    if (this.lastOffsetsStamp === stamp && 
        this.lastBlocksCount === blocks.length && 
        this.lastLogsCount === draggableLogs.length &&
        this.lastOriginX === this.originX &&
        this.lastOriginZ === this.originZ) {
       return;
    }
    this.lastOffsetsStamp = stamp;
    this.lastBlocksCount = blocks.length;
    this.lastLogsCount = draggableLogs.length;
    this.lastOriginX = this.originX;
    this.lastOriginZ = this.originZ;

    const offsetsExist = hasAnyOffsets();

    // Fast-path reconstruction from BaseTerrain Cache (zero string allocations)
    for (let i = 0; i < this.size * this.size; i++) {
        let h = this.T_base[i];
        
        if (offsetsExist) {
            const x = i % this.size;
            const z = (i / this.size) | 0;
            const wx = this.originX - WATER_HALF + x;
            const wz = this.originZ - WATER_HALF + z;
            const x0 = Math.floor(wx);
            const z0 = Math.floor(wz);
            h += getOffsetXY(x0, z0);
        }
        
        this.newT[i] = h;
        this.T_terrain[i] = h;
    }

    
    for (const block of blocks) {
      const bx = block.position[0];
      const by = block.position[1];
      const bz = block.position[2];
      
      if (block.type === 'mud') {
        const cx = Math.floor(bx) - this.originX + WATER_HALF;
        const cz = Math.floor(bz) - this.originZ + WATER_HALF;
        for (let ix = -1; ix <= 1; ix++) {
            for (let iz = -1; iz <= 1; iz++) {
                const px = cx + ix;
                const pz = cz + iz;
                if (px >= 0 && px < this.size && pz >= 0 && pz < this.size) {
                    // Distribute slightly lower on edges to form a mound
                    const edgeDrop = (Math.abs(ix) === 1 && Math.abs(iz) === 1) ? 0.05 : 0;
                    this.newT[px + pz * this.size] = Math.max(this.newT[px + pz * this.size], by + 0.25 - edgeDrop);
                }
            }
        }
      } else if (block.type === 'stick') {
        const rot = block.rotation[2];
        const dx = Math.sin(rot) * 2;
        const dz = Math.cos(rot) * 2;
        const p1x = bx - dx, p1z = bz - dz;
        const p2x = bx + dx, p2z = bz + dz;
        
        const minX = Math.max(0, Math.floor(Math.min(p1x, p2x) - 1) - this.originX + WATER_HALF);
        const maxX = Math.min(this.size - 1, Math.ceil(Math.max(p1x, p2x) + 1) - this.originX + WATER_HALF);
        const minZ = Math.max(0, Math.floor(Math.min(p1z, p2z) - 1) - this.originZ + WATER_HALF);
        const maxZ = Math.min(this.size - 1, Math.ceil(Math.max(p1z, p2z) + 1) - this.originZ + WATER_HALF);
        
        for (let x = minX; x <= maxX; x++) {
          for (let z = minZ; z <= maxZ; z++) {
            const wx = this.originX - WATER_HALF + x;
            const wz = this.originZ - WATER_HALF + z;
            
            const l2 = 16;
            let t = ((wx - p1x) * (p2x - p1x) + (wz - p1z) * (p2z - p1z)) / l2;
            t = Math.max(0, Math.min(1, t));
            const projX = p1x + t * (p2x - p1x);
            const projZ = p1z + t * (p2z - p1z);
            const dist = Math.sqrt((wx - projX)**2 + (wz - projZ)**2);
            
            if (dist < 0.8) { // Stick radius is 0.4, use 0.8 to ensure solid wall
              this.newT[x + z * this.size] = Math.max(this.newT[x + z * this.size], by + 0.4);
            }
          }
        }
      }
    }

    // Add draggable logs as obstacles
    for (const log of draggableLogs) {
      if (log.isDragged) continue; // Don't block water while being dragged
      if (log.rotation[0] < 1.0) continue; // Any rotation over 1.0 radian (e.g. resting on slope) counts as fallen
      
      const bx = log.position[0];
      const by = log.position[1];
      const bz = log.position[2];
      
      const rot = log.rotation[1]; // Y rotation
      const dx = Math.sin(rot) * 5.6; // Log is 11.2 units long
      const dz = Math.cos(rot) * 5.6;
      const p1x = bx - dx, p1z = bz - dz;
      const p2x = bx + dx, p2z = bz + dz;
      
      const minX = Math.max(0, Math.floor(Math.min(p1x, p2x) - 2) - this.originX + WATER_HALF);
      const maxX = Math.min(this.size - 1, Math.ceil(Math.max(p1x, p2x) + 2) - this.originX + WATER_HALF);
      const minZ = Math.max(0, Math.floor(Math.min(p1z, p2z) - 2) - this.originZ + WATER_HALF);
      const maxZ = Math.min(this.size - 1, Math.ceil(Math.max(p1z, p2z) + 2) - this.originZ + WATER_HALF);
      
      for (let x = minX; x <= maxX; x++) {
        for (let z = minZ; z <= maxZ; z++) {
          const wx = this.originX - WATER_HALF + x;
          const wz = this.originZ - WATER_HALF + z;
          
          const l2 = 125.44; // 11.2^2
          let t = ((wx - p1x) * (p2x - p1x) + (wz - p1z) * (p2z - p1z)) / l2;
          t = Math.max(0, Math.min(1, t));
          const projX = p1x + t * (p2x - p1x);
          const projZ = p1z + t * (p2z - p1z);
          const dist = Math.sqrt((wx - projX)**2 + (wz - projZ)**2);
          
          if (dist < 2.0) { // Log radius is ~1.12, use 2.0 for solid barrier overlapping grid diagonals
            // Mudded logs form a solid dam. Unmudded logs should let water flow so they can drift!
            const barrierHeight = log.isMudded ? 2.0 : 0.2; 
            this.newT[x + z * this.size] = Math.max(this.newT[x + z * this.size], by + barrierHeight);
          }
        }
      }
    }

    // Apply new terrain and displace water (prevents "slime" effect)
    for (let i = 0; i < this.size * this.size; i++) {
      const diff = this.newT[i] - this.T[i];
      if (diff > 0) {
        this.W[i] = Math.max(0, this.W[i] - diff);
      }
      this.T[i] = this.newT[i];
    }
  }

  simulate(bandStart?: number, bandEnd?: number) {
    const K = 0.25;
    const zStart = bandStart ?? 1;
    const zEnd = bandEnd ?? (this.size - 1);
    const isFullPass = (zStart <= 1 && zEnd >= this.size - 1);
    
    // Clear outFlow buffer — only clear the band we're processing + 1 row margin
    // for neighbor lookups. Full clear is needed on full pass.
    if (isFullPass) {
      this.outFlow.fill(0);
    } else {
      const clearStart = Math.max(0, zStart - 1) * this.size * 4;
      const clearEnd = Math.min(this.size, zEnd + 1) * this.size * 4;
      this.outFlow.fill(0, clearStart, clearEnd);
    }
    
    // Pass 1: Compute outflow for band (needs full neighbor read access)
    for (let z = Math.max(1, zStart); z < Math.min(this.size - 1, zEnd); z++) {
      for (let x = 1; x < this.size - 1; x++) {
        const idx = x + z * this.size;
        if (this.W[idx] <= 0.001) continue;
        
        const h = this.T[idx] + this.W[idx];
        
        const idxT = x + (z - 1) * this.size;
        const idxR = (x + 1) + z * this.size;
        const idxB = x + (z + 1) * this.size;
        const idxL = (x - 1) + z * this.size;
        
        const dhT = Math.max(0, h - (this.T[idxT] + this.W[idxT]));
        const dhR = Math.max(0, h - (this.T[idxR] + this.W[idxR]));
        const dhB = Math.max(0, h - (this.T[idxB] + this.W[idxB]));
        const dhL = Math.max(0, h - (this.T[idxL] + this.W[idxL]));
        
        let sum = dhT + dhR + dhB + dhL;
        if (sum > 0) {
          let scale = K;
          if (sum * K > this.W[idx]) {
            scale = this.W[idx] / sum;
          }
          
          const outIdx = idx * 4;
          this.outFlow[outIdx] = dhT * scale;
          this.outFlow[outIdx + 1] = dhR * scale;
          this.outFlow[outIdx + 2] = dhB * scale;
          this.outFlow[outIdx + 3] = dhL * scale;
        }
      }
    }
    
    // Pass 2: Apply flow + velocity + source/sink/absorption (merged for cache locality)
    for (let z = Math.max(1, zStart); z < Math.min(this.size - 1, zEnd); z++) {
      for (let x = 1; x < this.size - 1; x++) {
        const idx = x + z * this.size;
        const outIdx = idx * 4;
        
        const outT = this.outFlow[outIdx];
        const outR = this.outFlow[outIdx + 1];
        const outB = this.outFlow[outIdx + 2];
        const outL = this.outFlow[outIdx + 3];
        
        const inT = this.outFlow[(x + (z - 1) * this.size) * 4 + 2];
        const inR = this.outFlow[((x + 1) + z * this.size) * 4 + 3];
        const inB = this.outFlow[(x + (z + 1) * this.size) * 4 + 0];
        const inL = this.outFlow[((x - 1) + z * this.size) * 4 + 1];
        
        // Deep Occupancy Culling: Skip math completely for permanently dry cells
        if (this.W[idx] <= 0.001 && inT === 0 && inR === 0 && inB === 0 && inL === 0) {
          this.VX[idx] = 0;
          this.VZ[idx] = 0;
          continue;
        }
        
        this.W[idx] += (inT + inR + inB + inL) - (outT + outR + outB + outL);
        if (this.W[idx] < 0) this.W[idx] = 0;
        
        if (this.W[idx] > 0.01) {
          this.VX[idx] = (inL + outR - outL - inR) * 10; 
          this.VZ[idx] = (inT + outB - outT - inB) * 10;
        } else {
          this.VX[idx] = 0;
          this.VZ[idx] = 0;
        }
        
        // Ground absorption (merged into application pass for cache locality)
        const terrainH = this.T[idx];
        if (terrainH < SEA_LEVEL) {
          const targetW = SEA_LEVEL - terrainH;
          if (this.W[idx] < targetW) {
            this.W[idx] += (targetW - this.W[idx]) * 0.05;
          }
        } else if (this.W[idx] > 0) {
          this.W[idx] = Math.max(0, this.W[idx] - globalTerrainConfig.groundAbsorptionRate);
        }
      }
    }
    
    // Source and Sink (always full-width, runs on applicable rows within band)
    for (let x = 0; x < this.size; x++) {
      const wx = this.originX - WATER_HALF + x;
      
      // Upstream Source (row 1)
      if (zStart <= 1 && zEnd > 1) {
        const sourceZ = 1;
        const globalSourceZ = this.originZ - WATER_HALF + sourceZ;
        const riverX = getRiverCenter(globalSourceZ);
        
        if (globalSourceZ > -140 && Math.abs(wx - riverX) < globalTerrainConfig.riverWidth) {
          const idx = x + sourceZ * this.size;
          this.W[idx] += globalTerrainConfig.waterSourceRate; // Configured river flow
          if (this.W[idx] > 15.0) this.W[idx] = 15.0; 
        }
      }
      
      // Downstream Sink (last 2 rows) — never drain ocean/estuary cells below SEA_LEVEL
      if (zEnd >= this.size - 1) {
        const idx1 = x + (this.size - 2) * this.size;
        const idx2 = x + (this.size - 1) * this.size;
        if (this.T[idx1] < SEA_LEVEL) {
          this.W[idx1] = Math.max(this.W[idx1], SEA_LEVEL - this.T[idx1]);
        } else {
          this.W[idx1] *= 0.8;
        }
        if (this.T[idx2] < SEA_LEVEL) {
          this.W[idx2] = Math.max(this.W[idx2], SEA_LEVEL - this.T[idx2]);
        } else {
          this.W[idx2] = 0;
        }
      }
    }

    // East/West Sinks (within band) — preserve ocean/estuary cells below SEA_LEVEL
    for (let z = zStart; z < zEnd; z++) {
      const leftIdx = 0 + z * this.size;
      const rightIdx = (this.size - 1) + z * this.size;
      if (this.T[leftIdx] < SEA_LEVEL) {
        this.W[leftIdx] = Math.max(this.W[leftIdx], SEA_LEVEL - this.T[leftIdx]);
      } else {
        this.W[leftIdx] = 0;
      }
      if (this.T[rightIdx] < SEA_LEVEL) {
        this.W[rightIdx] = Math.max(this.W[rightIdx], SEA_LEVEL - this.T[rightIdx]);
      } else {
        this.W[rightIdx] = 0;
      }
    }
  }

  updateRenderY() {
    const W = this.W;
    const T = this.T;
    const T_terrain = this.T_terrain;
    const length = this.size * this.size;

    for (let i = 0; i < length; i++) {
      const w = W[i];
      if (w > globalTerrainConfig.waterRenderThreshold) {
        this.RenderY[i] = T[i] + w - 0.1;
      } else {
        const x = i % this.size;
        const z = Math.floor(i / this.size);
        
        let maxWetH = -1000;
        
        if (x > 0 && W[i - 1] > 0.05) maxWetH = Math.max(maxWetH, T[i - 1] + W[i - 1]);
        if (x < this.size - 1 && W[i + 1] > 0.05) maxWetH = Math.max(maxWetH, T[i + 1] + W[i + 1]);
        if (z > 0 && W[i - this.size] > 0.05) maxWetH = Math.max(maxWetH, T[i - this.size] + W[i - this.size]);
        if (z < this.size - 1 && W[i + this.size] > 0.05) maxWetH = Math.max(maxWetH, T[i + this.size] + W[i + this.size]);
        
        if (maxWetH > -999) {
           // Pull the water edge steeply down into the riverbank so it intersects
           // the terrain cleanly rather than shallowly 'slivering' along the slope.
           this.RenderY[i] = Math.min(T_terrain[i] - 0.5, maxWetH - 0.4);
        } else {
           // Fully dry terrain MUST be buried deep underground (-100) to ensure
           // the inactive water mesh never clips through steep mountain polygons.
           this.RenderY[i] = -100;
        }
      }
    }
    this.renderStamp++;
  }

  getSurfaceHeight(wx: number, wz: number): number {
    const x = Math.floor(wx) - this.originX + WATER_HALF;
    const z = Math.floor(wz) - this.originZ + WATER_HALF;
    if (x >= 0 && x < this.size && z >= 0 && z < this.size) {
      const idx = x + z * this.size;
      if (this.W[idx] > 0.15) {
        return this.T[idx] + this.W[idx];
      }
    }
    return -100;
  }

  getWaterDepth(wx: number, wz: number): number {
    const x = Math.floor(wx) - this.originX + WATER_HALF;
    const z = Math.floor(wz) - this.originZ + WATER_HALF;
    if (x >= 0 && x < this.size && z >= 0 && z < this.size) {
      const idx = x + z * this.size;
      return this.W[idx];
    }
    return 0;
  }

  getVelocity(wx: number, wz: number): { x: number, z: number } {
    const x = Math.floor(wx) - this.originX + WATER_HALF;
    const z = Math.floor(wz) - this.originZ + WATER_HALF;
    if (x >= 0 && x < this.size && z >= 0 && z < this.size) {
      const idx = x + z * this.size;
      _velScratch.x = this.VX[idx];
      _velScratch.z = this.VZ[idx];
      return _velScratch;
    }
    _velScratch.x = 0;
    _velScratch.z = 0;
    return _velScratch;
  }
}

export const waterEngine = new WaterEngine();
