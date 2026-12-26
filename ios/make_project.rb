# Sinh lại ToanCanh360.xcodeproj: gem install xcodeproj && ruby ios/make_project.rb
require 'xcodeproj'
Dir.chdir(__dir__)
pr = Xcodeproj::Project.new('ToanCanh360.xcodeproj')
t = pr.new_target(:application, 'ToanCanh360', :ios, '15.0', nil, :swift)
g = pr.main_group.new_group('App', 'App')
t.add_file_references([g.new_file('App.swift')]); g.new_file('Info.plist')
t.add_resources([g.new_file('Assets.xcassets')])
web = pr.main_group.new_reference('../web'); web.last_known_file_type = 'folder'; t.add_resources([web])
t.build_configurations.each do |c|
  c.build_settings.merge!('PRODUCT_BUNDLE_IDENTIFIER' => 'vn.toancanh360', 'PRODUCT_NAME' => '$(TARGET_NAME)', 'INFOPLIST_FILE' => 'App/Info.plist', 'GENERATE_INFOPLIST_FILE' => 'NO',
    'SWIFT_VERSION' => '5.0', 'TARGETED_DEVICE_FAMILY' => '1', 'CODE_SIGN_STYLE' => 'Automatic', 'MARKETING_VERSION' => '1.0', 'CURRENT_PROJECT_VERSION' => '1', 'ASSETCATALOG_COMPILER_APPICON_NAME' => 'AppIcon')
end
pr.save
s = Xcodeproj::XCScheme.new; s.add_build_target(t); s.set_launch_target(t); s.save_as(pr.path, 'ToanCanh360', true)
