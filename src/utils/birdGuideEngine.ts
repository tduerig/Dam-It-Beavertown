/**
 * AI Bird Trajectory & Ride-Along Camera Rig Engine (Pure TS, Zero-GC, Track-A Safe)
 *
 * Models a serene Pacific Northwest River Osprey / Kingfisher guide bird
 * (`cruise` -> `orbit` -> `thermal`) and its critically-damped chase-behind
 * + POI-framing camera rig.
 *
 * Zero per-frame heap allocations: all state is stored in flat primitive fields
 * and mutated in-place inside `update(dt, world)`.
 */

export type BirdFlightState = 'cruise' | 'orbit' | 'thermal' | 'swoop';

export type BirdPOICategory = 'beaver' | 'dam' | 'pond' | 'otter' | 'bear' | 'estuary';

export interface BirdPOI {
  id: string;
  category: BirdPOICategory;
  label: string;
  x: number;
  y: number;
  z: number;
  orbitRadius?: number;
  orbitDuration?: number;
}

export interface BirdWorldQuery {
  getTerrainHeight(x: number, z: number): number;
  getWaterSurfaceHeight(x: number, z: number): number;
  getRiverCenter(z: number): number;
}

export interface BirdGuideConfig {
  cruiseSpeedMin: number;
  cruiseSpeedMax: number;
  orbitSpeed: number;
  maxTurnRate: number;        // rad/s (<= 0.38)
  maxClimbRate: number;       // m/s   (<= 2.2)
  maxDescentRate: number;     // m/s
  maxRoll: number;            // rad   (<= 0.30)
  minBirdFloor: number;       // m above terrain/water (>= 6.0)
  minCamFloor: number;        // m above terrain/water (>= 5.0)
  camFollowDist: number;      // m behind bird (~6.8)
  camFollowHeight: number;    // m above bird  (~2.2)
  maxCamYawRate: number;      // rad/s (<= 0.45)
  maxCamPitchRate: number;    // rad/s (<= 0.30)
}

export const DEFAULT_BIRD_CONFIG: BirdGuideConfig = {
  cruiseSpeedMin: 5.5,
  cruiseSpeedMax: 7.4,
  orbitSpeed: 5.0,
  maxTurnRate: 0.36,
  maxClimbRate: 2.1,
  maxDescentRate: 1.9,
  maxRoll: 0.29,
  minBirdFloor: 6.2,
  minCamFloor: 5.2,
  camFollowDist: 6.8,
  camFollowHeight: 2.2,
  maxCamYawRate: 0.42,
  maxCamPitchRate: 0.27,
};

const TWO_PI = Math.PI * 2;
const LOOKAT_PROJECT_DIST = 20.0;

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= TWO_PI;
  while (a < -Math.PI) a += TWO_PI;
  return a;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class BirdGuideEngine {
  public readonly config: BirdGuideConfig;

  // ── Bird kinematic state (flat primitives, zero-GC) ──────────────
  public birdX = 0;
  public birdY = 14;
  public birdZ = 0;
  public birdYaw = 0;          // 0 = +Z, PI/2 = +X
  public birdPitch = 0;
  public birdRoll = 0;
  public birdSpeed = 6.2;
  public birdVy = 0;
  public birdYawRate = 0;

  // ── Visual animation state ───────────────────────────────────────
  public wingFlapPhase = 0;
  public isGliding = false;
  public isSwooping = false;
  public wingTuck = 0; // 0 = full spread, 1 = sleek dive tuck
  public swoopSplashPending = false;
  public swoopCount = 0;
  public state: BirdFlightState = 'cruise';
  public elapsed = 0;

  // ── Camera rig state (critically-damped position + rate-limited look) ─
  public camX = 0;
  public camY = 16;
  public camZ = -6.8;
  public camYaw = 0;
  public camPitch = -0.15;
  public camYawRate = 0;
  public camPitchRate = 0;
  public lookAtX = 0;
  public lookAtY = 12;
  public lookAtZ = 14;

  // ── POI Director state ───────────────────────────────────────────
  private pois: BirdPOI[] = [];
  private poiIndex = 0;
  private orbitTimer = 0;
  private orbitDuration = 12.0;
  private orbitDir = 1; // +1 CCW, -1 CW
  private thermalTimer = 0;
  private thermalCooldown = 0;
  private thermalTargetAlt = 0;
  private thermalCenterX = 0;
  private thermalCenterZ = 0;
  private swoopCooldown = 14.0;
  private swoopTimer = 0;
  private swoopPhase: 'dive' | 'skim' | 'climb' = 'dive';
  private swoopTargetX = 0;
  private swoopTargetZ = 0;
  private swoopWaterY = 0;
  private initialized = false;
  private visitedCategories: Set<BirdPOICategory> = new Set();

  constructor(config?: Partial<BirdGuideConfig>) {
    this.config = { ...DEFAULT_BIRD_CONFIG, ...config };
  }

  /** Replace or update the live POI tour list (e.g. when player moves or dam grows). */
  public setPOIs(pois: BirdPOI[]): void {
    this.pois = pois;
    if (this.poiIndex >= this.pois.length) {
      this.poiIndex = 0;
    }
  }

  /** Update coordinates of an existing POI in-place (zero-GC live tracking for beaver/otter/bear). */
  public updatePOIPosition(id: string, x: number, y: number, z: number): void {
    for (let i = 0; i < this.pois.length; i++) {
      if (this.pois[i].id === id) {
        this.pois[i].x = x;
        this.pois[i].y = y;
        this.pois[i].z = z;
        return;
      }
    }
  }

  public getActivePOI(): BirdPOI | null {
    if (this.pois.length === 0) return null;
    return this.pois[this.poiIndex % this.pois.length];
  }

  public getVisitedCategoryCount(): number {
    return this.visitedCategories.size;
  }

  /** Spawn/reset bird near the first POI (or explicit coordinates) with clean initial camera framing. */
  public reset(startX: number, startZ: number, world: BirdWorldQuery, initialYaw = 0): void {
    const groundY = this.sampleSurfaceFloor(startX, startZ, world);
    this.birdX = startX;
    this.birdZ = startZ;
    this.birdY = groundY + 10.5;
    this.birdYaw = wrapAngle(initialYaw);
    this.birdPitch = 0;
    this.birdRoll = 0;
    this.birdSpeed = 6.2;
    this.birdVy = 0;
    this.birdYawRate = 0;
    this.wingFlapPhase = 0;
    this.isGliding = true;
    this.isSwooping = false;
    this.wingTuck = 0;
    this.swoopSplashPending = false;
    this.swoopCount = 0;
    this.state = 'cruise';
    this.elapsed = 0;
    this.poiIndex = 0;
    this.orbitTimer = 0;
    this.orbitDuration = 12.0;
    this.orbitDir = 1;
    this.thermalTimer = 0;
    this.thermalCooldown = 0;
    this.swoopCooldown = 14.0;
    this.swoopTimer = 0;
    this.swoopPhase = 'dive';
    this.visitedCategories.clear();

    // Place camera cleanly behind & above bird
    const sinY = Math.sin(this.birdYaw);
    const cosY = Math.cos(this.birdYaw);
    this.camX = this.birdX - sinY * this.config.camFollowDist;
    this.camZ = this.birdZ - cosY * this.config.camFollowDist;
    const camGround = this.sampleSurfaceFloor(this.camX, this.camZ, world);
    this.camY = Math.max(this.birdY + this.config.camFollowHeight, camGround + this.config.minCamFloor);

    // Aim smoothly ahead
    this.camYaw = this.birdYaw;
    this.camPitch = -0.16;
    this.camYawRate = 0;
    this.camPitchRate = 0;
    this.updateLookAtFromAngles();
    this.initialized = true;
  }

  /** Skip immediately to the next scenic POI (smoothly transitions without snapping camera). */
  public nextPOI(world?: BirdWorldQuery): BirdPOI | null {
    if (this.pois.length === 0) return null;
    this.poiIndex = (this.poiIndex + 1) % this.pois.length;
    this.orbitTimer = 0;
    this.orbitDir = (this.poiIndex % 2 === 0) ? 1 : -1;
    const poi = this.pois[this.poiIndex];
    this.orbitDuration = poi.orbitDuration ?? (11.0 + (this.poiIndex % 3) * 1.5); // 11–14s

    // If next POI is significantly higher in elevation, enter a gentle climbing thermal
    if (world && this.thermalCooldown <= 0) {
      const poiSurface = this.sampleSurfaceFloor(poi.x, poi.z, world);
      if (poiSurface + 9.5 - this.birdY > 7.5) {
        this.state = 'thermal';
        this.thermalTimer = 0;
        this.thermalTargetAlt = poiSurface + 10.5;
        this.thermalCenterX = this.birdX + Math.sin(this.birdYaw) * 10;
        this.thermalCenterZ = this.birdZ + Math.cos(this.birdYaw) * 10;
        return poi;
      }
    }

    this.state = 'cruise';
    return poi;
  }

  private sampleSurfaceFloor(x: number, z: number, world: BirdWorldQuery): number {
    const tY = world.getTerrainHeight(x, z);
    const wY = world.getWaterSurfaceHeight(x, z);
    const validWater = wY > -45 ? wY : -1e6;
    return tY > validWater ? tY : validWater;
  }

  private updateLookAtFromAngles(): void {
    const cosP = Math.cos(this.camPitch);
    this.lookAtX = this.camX + Math.sin(this.camYaw) * cosP * LOOKAT_PROJECT_DIST;
    this.lookAtY = this.camY + Math.sin(this.camPitch) * LOOKAT_PROJECT_DIST;
    this.lookAtZ = this.camZ + Math.cos(this.camYaw) * cosP * LOOKAT_PROJECT_DIST;
  }

  /**
   * Advance bird flight physics and critically-damped camera rig by `dt` seconds.
   * Safe against large/zero `dt` spikes and guarantees zero NaNs.
   */
  public update(rawDt: number, world: BirdWorldQuery): void {
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0.016, 0.001, 0.1);
    if (!this.initialized) {
      const first = this.getActivePOI();
      this.reset(first ? first.x - 12 : 0, first ? first.z - 18 : 0, world, 0);
    }

    this.elapsed += dt;
    if (this.thermalCooldown > 0) this.thermalCooldown = Math.max(0, this.thermalCooldown - dt);
    if (this.swoopCooldown > 0) this.swoopCooldown = Math.max(0, this.swoopCooldown - dt);
    const poi = this.getActivePOI();

    // ── 1. Determine horizontal steering & target speed by flight state ──
    let desiredYaw = this.birdYaw;
    let targetSpeed = 6.4;
    let poiTargetAlt = -1e6;

    if (poi) {
      const dx = poi.x - this.birdX;
      const dz = poi.z - this.birdZ;
      const distSq = dx * dx + dz * dz;
      const dist = Math.sqrt(distSq);
      const orbitR = poi.orbitRadius ?? 15.0;

      if (this.state === 'swoop') {
        this.swoopTimer += dt;
        const sdx = this.swoopTargetX - this.birdX;
        const sdz = this.swoopTargetZ - this.birdZ;
        const sDist = Math.sqrt(sdx * sdx + sdz * sdz);
        if (this.swoopPhase === 'dive') {
          desiredYaw = sDist > 1.5 ? Math.atan2(sdx, sdz) : this.birdYaw;
          targetSpeed = 7.4;
          poiTargetAlt = this.swoopWaterY + 1.5;
          if (this.birdY <= this.swoopWaterY + 2.1 || this.swoopTimer >= 3.4) {
            this.swoopPhase = 'skim';
            this.swoopTimer = 0;
            this.swoopSplashPending = true;
            this.swoopCount++;
          }
        } else if (this.swoopPhase === 'skim') {
          desiredYaw = this.birdYaw;
          targetSpeed = 6.8;
          poiTargetAlt = this.swoopWaterY + 1.5;
          if (this.swoopTimer >= 0.85) {
            this.swoopPhase = 'climb';
            this.swoopTimer = 0;
          }
        } else {
          // Graceful climb back up into scenic orbit
          desiredYaw = this.birdYaw;
          targetSpeed = 5.6;
          poiTargetAlt = this.swoopWaterY + 9.8;
          if (this.birdY >= this.swoopWaterY + 8.2 || this.swoopTimer >= 3.2) {
            this.state = 'orbit';
            this.swoopTimer = 0;
          }
        }
      } else if (this.state === 'thermal') {
        this.thermalTimer += dt;
        // Gentle climbing spiral around thermal center
        const tdx = this.birdX - this.thermalCenterX;
        const tdz = this.birdZ - this.thermalCenterZ;
        const tDist = Math.sqrt(tdx * tdx + tdz * tdz) || 1.0;
        const radX = tdx / tDist;
        const radZ = tdz / tDist;
        const tanX = -radZ * this.orbitDir;
        const tanZ = radX * this.orbitDir;
        const radialPull = clamp((13.0 - tDist) * 0.08, -0.5, 0.5);
        desiredYaw = Math.atan2(tanX + radX * radialPull, tanZ + radZ * radialPull);
        targetSpeed = 5.6;
        poiTargetAlt = this.thermalTargetAlt;

        if (this.birdY >= this.thermalTargetAlt - 1.0 || this.thermalTimer >= 8.5) {
          this.state = 'cruise';
          this.thermalCooldown = 22.0;
        }
      } else if (this.state === 'orbit') {
        this.visitedCategories.add(poi.category);
        this.orbitTimer += dt;
        // Smooth circular tangent steering around POI
        const invDist = dist > 0.001 ? 1.0 / dist : 1.0;
        const radX = -dx * invDist; // from POI to bird
        const radZ = -dz * invDist;
        // Tangent vector
        const tanX = -radZ * this.orbitDir;
        const tanZ = radX * this.orbitDir;
        // Radial correction keeps orbit cleanly at orbitR
        const radialErr = clamp((orbitR - dist) / orbitR, -0.75, 0.75);
        const steerX = tanX + radX * radialErr * 0.9;
        const steerZ = tanZ + radZ * radialErr * 0.9;
        desiredYaw = Math.atan2(steerX, steerZ);
        targetSpeed = this.config.orbitSpeed;

        const poiSurface = this.sampleSurfaceFloor(poi.x, poi.z, world);
        poiTargetAlt = poiSurface + 9.5;

        // Periodic Osprey fish-swoop dive over water POIs ('pond', 'otter', 'dam')
        if (
          this.swoopCooldown <= 0 &&
          this.orbitTimer >= 2.2 &&
          (poi.category === 'pond' || poi.category === 'otter' || poi.category === 'dam')
        ) {
          const wAtPoi = world.getWaterSurfaceHeight(poi.x, poi.z);
          if (wAtPoi > -45 && dist >= 7.0) {
            this.state = 'swoop';
            this.swoopPhase = 'dive';
            this.swoopTimer = 0;
            this.swoopTargetX = poi.x;
            this.swoopTargetZ = poi.z;
            this.swoopWaterY = wAtPoi;
            this.swoopCooldown = 28.0 + (this.poiIndex % 3) * 3.5; // 28–35s cooldown
          }
        }

        if (this.state === 'orbit' && this.orbitTimer >= this.orbitDuration) {
          this.nextPOI(world);
        }
      } else {
        // 'cruise': lazy S-curve along river valley toward active POI
        const toPoiYaw = Math.atan2(dx, dz);
        // Taper S-curve weave to 0 as we approach orbit entry so transition is silky
        const weaveFade = clamp((dist - (orbitR + 6.0)) / 24.0, 0.0, 1.0);
        const weaveAngle = Math.sin(this.elapsed * 0.42) * 0.24 * weaveFade;
        desiredYaw = wrapAngle(toPoiYaw + weaveAngle);

        // Cruise speed: slightly brisker on long valley transits, gentler when nearing POI
        const speedT = clamp((dist - orbitR) / 50.0, 0.0, 1.0);
        targetSpeed = this.config.cruiseSpeedMin + (this.config.cruiseSpeedMax - this.config.cruiseSpeedMin) * speedT;

        const poiSurface = this.sampleSurfaceFloor(poi.x, poi.z, world);
        poiTargetAlt = poiSurface + 10.0;

        if (dist <= orbitR + 6.5) {
          this.state = 'orbit';
          this.orbitTimer = 0;
          this.visitedCategories.add(poi.category);
        } else if (this.thermalCooldown <= 0 && poiSurface + 10.0 - this.birdY > 9.5 && dist > 32.0) {
          // Enter thermal if ascending steeply toward alpine headwaters
          this.state = 'thermal';
          this.thermalTimer = 0;
          this.thermalTargetAlt = poiSurface + 11.0;
          this.thermalCenterX = this.birdX + Math.sin(this.birdYaw) * 10;
          this.thermalCenterZ = this.birdZ + Math.cos(this.birdYaw) * 10;
        }
      }
    } else {
      // Fallback river valley meander if no POIs provided
      const aheadZ = this.birdZ + 18.0;
      const riverX = world.getRiverCenter(aheadZ);
      desiredYaw = Math.atan2(riverX - this.birdX, 18.0);
      targetSpeed = 6.2;
    }

    // ── 2. Smooth angular velocity & speed integration ───────────────
    const yawDiff = wrapAngle(desiredYaw - this.birdYaw);
    const targetYawRate = clamp(yawDiff * 1.15, -this.config.maxTurnRate, this.config.maxTurnRate);
    const yawAlpha = 1.0 - Math.exp(-dt * 4.2);
    this.birdYawRate += (targetYawRate - this.birdYawRate) * yawAlpha;
    this.birdYaw = wrapAngle(this.birdYaw + this.birdYawRate * dt);

    const prevSpeed = this.birdSpeed;
    const speedAlpha = 1.0 - Math.exp(-dt * 2.2);
    this.birdSpeed += (targetSpeed - this.birdSpeed) * speedAlpha;
    const speedAccel = (this.birdSpeed - prevSpeed) / dt;

    const fwdX = Math.sin(this.birdYaw);
    const fwdZ = Math.cos(this.birdYaw);
    this.birdX += fwdX * this.birdSpeed * dt;
    this.birdZ += fwdZ * this.birdSpeed * dt;

    // ── 3. Forward terrain lookahead (+6m, +14m, +24m) + altitude control ──
    const t0 = world.getTerrainHeight(this.birdX, this.birdZ);
    const t6 = world.getTerrainHeight(this.birdX + fwdX * 6.0, this.birdZ + fwdZ * 6.0);
    const t14 = world.getTerrainHeight(this.birdX + fwdX * 14.0, this.birdZ + fwdZ * 14.0);
    const t24 = world.getTerrainHeight(this.birdX + fwdX * 24.0, this.birdZ + fwdZ * 24.0);
    let maxLookaheadTerrain = t0;
    if (t6 > maxLookaheadTerrain) maxLookaheadTerrain = t6;
    if (t14 > maxLookaheadTerrain) maxLookaheadTerrain = t14;
    if (t24 > maxLookaheadTerrain) maxLookaheadTerrain = t24;

    const w0 = world.getWaterSurfaceHeight(this.birdX, this.birdZ);
    const validW0 = w0 > -45 ? w0 : -1e6;
    const localSurface = t0 > validW0 ? t0 : validW0;

    let targetAlt = maxLookaheadTerrain + 8.5;
    if (validW0 + 10.5 > targetAlt) targetAlt = validW0 + 10.5;
    if (this.state === 'swoop') {
      // During fish-swoop dive/skim, allow bird to descend smoothly to waterY + 1.5 while keeping terrain clearance
      const safeTerrainAlt = t0 + 2.2;
      targetAlt = Math.max(poiTargetAlt, safeTerrainAlt);
    } else if (this.state === 'thermal' && poiTargetAlt > targetAlt) {
      targetAlt = poiTargetAlt;
    } else if (this.state === 'orbit' && poiTargetAlt > targetAlt) {
      targetAlt = poiTargetAlt;
    } else if (this.state === 'cruise' && poiTargetAlt > targetAlt) {
      // Hold gained elevation smoothly while cruising up-valley toward a higher POI
      targetAlt = targetAlt + (poiTargetAlt - targetAlt) * 0.65;
    }

    const maxDescent = this.state === 'swoop' && this.swoopPhase === 'dive' ? 2.9 : this.config.maxDescentRate;
    const maxClimb = this.state === 'swoop' && this.swoopPhase === 'climb' ? 2.4 : this.config.maxClimbRate;
    const desiredVy = clamp((targetAlt - this.birdY) * 0.95, -maxDescent, maxClimb);
    const vyAlpha = 1.0 - Math.exp(-dt * 3.0);
    this.birdVy += (desiredVy - this.birdVy) * vyAlpha;
    this.birdY += this.birdVy * dt;

    // Hard terrain/water clearance floor (>= 6.2m normally; >= 1.35m above water during intentional swoop skim)
    const birdFloor = this.state === 'swoop'
      ? Math.max(t0 + 1.5, validW0 + 1.35)
      : localSurface + this.config.minBirdFloor;
    if (this.birdY < birdFloor) {
      this.birdY = birdFloor;
      if (this.birdVy < 0) this.birdVy = 0;
    }

    // ── 4. Banking roll, pitch, and wing-flap / glide / swoop-tuck state ──
    const targetRoll = clamp(-this.birdYawRate * 0.78, -this.config.maxRoll, this.config.maxRoll);
    const attAlpha = 1.0 - Math.exp(-dt * 4.0);
    this.birdRoll += (targetRoll - this.birdRoll) * attAlpha;

    const targetPitch = clamp(Math.atan2(this.birdVy, Math.max(1.0, this.birdSpeed)), -0.38, 0.36);
    this.birdPitch += (targetPitch - this.birdPitch) * attAlpha;

    this.isSwooping = this.state === 'swoop' && (this.swoopPhase === 'dive' || this.swoopPhase === 'skim');
    const targetTuck = this.state === 'swoop' && this.swoopPhase === 'dive' ? 1.0 : this.state === 'swoop' && this.swoopPhase === 'skim' ? 0.55 : 0.0;
    this.wingTuck += (targetTuck - this.wingTuck) * (1.0 - Math.exp(-dt * 5.0));

    const needsLift =
      this.state === 'thermal' ||
      (this.state === 'swoop' && this.swoopPhase === 'climb') ||
      this.birdVy > 0.45 ||
      speedAccel > 0.35;
    const glideCycle = Math.sin(this.elapsed * 0.55) > -0.15;
    this.isGliding = this.isSwooping || (!needsLift && glideCycle);
    if (this.isGliding) {
      // Gently level wings into a serene dihedral glide (or dive tuck)
      this.wingFlapPhase *= Math.exp(-dt * 4.0);
    } else {
      const flapRate = this.state === 'swoop' && this.swoopPhase === 'climb' ? 10.5 : 7.8;
      this.wingFlapPhase = (this.wingFlapPhase + dt * flapRate) % TWO_PI;
    }

    // ── 5. Critically-damped Chase-Behind + POI-Framing Camera Rig ───
    // Subtle outward offset during orbit gives an unobstructed hero sightline past the bird
    let sideOffX = 0;
    let sideOffZ = 0;
    if (poi && this.state === 'orbit') {
      const toBirdX = this.birdX - poi.x;
      const toBirdZ = this.birdZ - poi.z;
      const toBirdLen = Math.sqrt(toBirdX * toBirdX + toBirdZ * toBirdZ) || 1.0;
      sideOffX = (toBirdX / toBirdLen) * 2.0;
      sideOffZ = (toBirdZ / toBirdLen) * 2.0;
    }

    const desCamX = this.birdX - fwdX * this.config.camFollowDist + sideOffX;
    const desCamZ = this.birdZ - fwdZ * this.config.camFollowDist + sideOffZ;
    const desCamSurface = this.sampleSurfaceFloor(desCamX, desCamZ, world);
    const followHeight = this.state === 'swoop' ? 3.5 : this.config.camFollowHeight;
    const desCamY = Math.max(this.birdY + followHeight, desCamSurface + this.config.minCamFloor);

    const camHorizAlpha = 1.0 - Math.exp(-dt * 3.2);
    const camVertAlpha = 1.0 - Math.exp(-dt * 3.5);
    this.camX += (desCamX - this.camX) * camHorizAlpha;
    this.camZ += (desCamZ - this.camZ) * camHorizAlpha;
    this.camY += (desCamY - this.camY) * camVertAlpha;

    // Enforce smooth terrain/water floor at actual camera coordinates
    const actualCamSurface = this.sampleSurfaceFloor(this.camX, this.camZ, world);
    const camFloor = actualCamSurface + this.config.minCamFloor;
    if (this.camY < camFloor) {
      this.camY = camFloor;
    }

    // Blend lookAt: 65% ahead along bird path + 35% toward active POI (boosted to 46% in orbit for hero framing)
    const aheadX = this.birdX + fwdX * 14.0;
    const aheadY = this.birdY - 1.2;
    const aheadZ = this.birdZ + fwdZ * 14.0;

    let targetLookX = aheadX;
    let targetLookY = aheadY;
    let targetLookZ = aheadZ;
    if (poi) {
      const poiBlend = this.state === 'orbit' ? 0.46 : 0.35;
      const aheadBlend = 1.0 - poiBlend;
      targetLookX = aheadX * aheadBlend + poi.x * poiBlend;
      targetLookY = aheadY * aheadBlend + (poi.y + 0.8) * poiBlend;
      targetLookZ = aheadZ * aheadBlend + poi.z * poiBlend;
    }

    const ldx = targetLookX - this.camX;
    const ldy = targetLookY - this.camY;
    const ldz = targetLookZ - this.camZ;
    const lHoriz = Math.sqrt(ldx * ldx + ldz * ldz) || 0.001;
    const desCamYaw = Math.atan2(ldx, ldz);
    const desCamPitch = clamp(Math.atan2(ldy, lHoriz), -0.68, 0.38);

    // Rate-limited critically-damped camera orientation (zero whip / motion sickness)
    const camYawErr = wrapAngle(desCamYaw - this.camYaw);
    const targetCamYawRate = clamp(camYawErr * 1.4, -this.config.maxCamYawRate, this.config.maxCamYawRate);
    const camRotAlpha = 1.0 - Math.exp(-dt * 4.5);
    this.camYawRate += (targetCamYawRate - this.camYawRate) * camRotAlpha;
    this.camYaw = wrapAngle(this.camYaw + this.camYawRate * dt);

    const camPitchErr = desCamPitch - this.camPitch;
    const targetCamPitchRate = clamp(camPitchErr * 1.4, -this.config.maxCamPitchRate, this.config.maxCamPitchRate);
    this.camPitchRate += (targetCamPitchRate - this.camPitchRate) * camRotAlpha;
    this.camPitch = clamp(this.camPitch + this.camPitchRate * dt, -0.72, 0.42);

    this.updateLookAtFromAngles();
  }
}
