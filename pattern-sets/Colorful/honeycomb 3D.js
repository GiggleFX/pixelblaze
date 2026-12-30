
export function beforeRender(delta) {
  tf = 5
  t1 = wave(time(.15*tf))*PI2
  t2 = wave(time(.19*tf))*PI2
  zoom = 2+wave(time(.1*tf))*5
  t3 = wave(time(.13*tf))
  t4 = (time(.01*tf))
}

export function render(index) {
  render3D(index, index/pixelCount, 0, 0)
}

export function render2D(index, x, y, z) {
  render3D(index, x, y, 0)
}

export function render3D(index, x, y, z) {
  h = (1 + sin(x*zoom + t1) + cos(y*zoom + t2) + cos(z*zoom + t2 + .3))*.5
  v = wave(h + t4)
  v = v*v*v
  h = triangle(h%1)/2 + t3
  hsv(h,1,v)
}